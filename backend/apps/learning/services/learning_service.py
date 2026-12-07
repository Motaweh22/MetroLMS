"""Multi-source Enrollment, D-06 Attempt Isolation, D-07 Group Removal & D-12 Progress Services."""
from __future__ import annotations

from django.db import transaction
from django.utils import timezone

from apps.courses.models import Course, LessonItem, Module, PublishedCourseVersion
from apps.governance.services.governance_service import record_audit_log
from apps.groups.models import GroupRenewalCycle, TrainingGroup
from apps.identity.models import User
from apps.learning.models import CourseAttempt, Enrollment, EnrollmentSourceGrant, LessonProgress


class LearningDomainError(Exception):
    """Domain validation, access, or state conflict error in apps.learning."""

    def __init__(self, code: str, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


def _build_ordinal_position_map(lessons: list[LessonItem]) -> dict[tuple[int, int], LessonItem]:
    """Map (module_ordinal_idx, lesson_ordinal_idx) -> LessonItem in exact CourseSerializer order."""
    mod_order: list[int] = []
    by_mod: dict[int, list[LessonItem]] = {}
    for item in lessons:
        mid = item.module_id
        if mid not in by_mod:
            mod_order.append(mid)
            by_mod[mid] = []
        by_mod[mid].append(item)
    out: dict[tuple[int, int], LessonItem] = {}
    for m_idx, mid in enumerate(mod_order):
        for l_idx, item in enumerate(by_mod[mid]):
            out[(m_idx, l_idx)] = item
    return out


def _sync_unsealed_attempt_to_latest_published_version(attempt: CourseAttempt, course: Course) -> None:
    """Keep active unsealed CourseAttempt aligned when a course publishes a newer PublishedCourseVersion."""
    if attempt.is_sealed:
        return
    latest_pub = PublishedCourseVersion.objects.filter(course=course).order_by("-version_number").first()
    if latest_pub is None or attempt.published_version_id == latest_pub.id:
        return

    old_lessons = list(
        LessonItem.objects.select_related("module")
        .filter(module__published_version_id=attempt.published_version_id)
        .order_by("module__sort_order", "module__id", "sort_order", "id")
    )
    new_lessons = list(
        LessonItem.objects.select_related("module")
        .filter(module__published_version_id=latest_pub.id)
        .order_by("module__sort_order", "module__id", "sort_order", "id")
    )
    if not new_lessons:
        return

    old_ord = _build_ordinal_position_map(old_lessons)
    old_to_ord = {item.id: pos for pos, item in old_ord.items()}
    new_ord = _build_ordinal_position_map(new_lessons)
    new_by_sort = {(nl.module.sort_order, nl.sort_order): nl for nl in new_lessons}
    new_by_title = {nl.title: nl for nl in new_lessons}

    old_to_new: dict[int, LessonItem] = {}
    for ol in old_lessons:
        ord_pos = old_to_ord.get(ol.id)
        matched = (
            (new_ord.get(ord_pos) if ord_pos is not None else None)
            or new_by_sort.get((ol.module.sort_order, ol.sort_order))
            or new_by_title.get(ol.title)
        )
        if matched is not None:
            old_to_new[ol.id] = matched

    used_new_ids: set[int] = set()
    for lp in list(LessonProgress.objects.filter(course_attempt=attempt).order_by("-is_completed", "-updated_at", "id")):
        target_lesson = old_to_new.get(lp.lesson_item_id)
        if target_lesson is None or target_lesson.id in used_new_ids:
            lp.delete()
            continue
        used_new_ids.add(target_lesson.id)
        if lp.lesson_item_id != target_lesson.id:
            lp.lesson_item = target_lesson
            lp.save(update_fields=["lesson_item"])

    attempt.published_version = latest_pub
    attempt.save(update_fields=["published_version"])


def compute_course_progress(attempt: CourseAttempt, *, is_refresher: bool = False) -> dict:
    """Compute D-12 integer rounded progress with strict 100% gate (never persisted, OD-PF-02)."""
    pub_lessons = list(
        LessonItem.objects.select_related("module")
        .filter(module__published_version_id=attempt.published_version_id)
        .order_by("module__sort_order", "module__id", "sort_order", "id")
    )
    lesson_ids = [l.id for l in pub_lessons]
    total = len(lesson_ids)
    completed_ids: list[str] = []
    items_progress: dict[str, dict] = {}
    last_watched_item_id: str | None = None
    last_watched_lesson_title: str = ""

    if total == 0:
        completed = 0
        percent = 0
    else:
        # Map published LessonItem ID -> corresponding CourseDraft LessonItem ID (if draft exists)
        # because CourseSerializer serves CourseDraft lesson IDs when a draft is present on the course.
        pub_to_draft_id: dict[int, int] = {}
        course_id = getattr(attempt.published_version, "course_id", None)
        if course_id is None:
            course_id = (
                PublishedCourseVersion.objects.filter(pk=attempt.published_version_id)
                .values_list("course_id", flat=True)
                .first()
            )
        if course_id is not None:
            draft_lessons = list(
                LessonItem.objects.select_related("module")
                .filter(module__course_draft__course_id=course_id)
                .order_by("module__sort_order", "module__id", "sort_order", "id")
            )
            if draft_lessons:
                pub_ord = _build_ordinal_position_map(pub_lessons)
                pub_id_to_ord = {item.id: pos for pos, item in pub_ord.items()}
                draft_ord = _build_ordinal_position_map(draft_lessons)
                by_pos = {(dl.module.sort_order, dl.sort_order): dl.id for dl in draft_lessons}
                by_title = {dl.title: dl.id for dl in draft_lessons}
                for pl in pub_lessons:
                    ord_pos = pub_id_to_ord.get(pl.id)
                    ord_draft = draft_ord.get(ord_pos) if ord_pos is not None else None
                    matched_draft_id = (
                        (ord_draft.id if ord_draft is not None else None)
                        or by_pos.get((pl.module.sort_order, pl.sort_order))
                        or by_title.get(pl.title)
                    )
                    if matched_draft_id is not None:
                        pub_to_draft_id[pl.id] = matched_draft_id

        pub_title_by_id = {pl.id: pl.title for pl in pub_lessons}
        rows = list(
            LessonProgress.objects.filter(
                course_attempt=attempt,
                lesson_item_id__in=lesson_ids,
            ).order_by("updated_at", "id")
        )
        completed_pub_count = 0
        for r in rows:
            pub_key = str(r.lesson_item_id)
            draft_id = pub_to_draft_id.get(r.lesson_item_id)
            draft_key = str(draft_id) if draft_id is not None else None
            if r.is_completed:
                completed_pub_count += 1
                completed_ids.append(pub_key)
                if draft_key and draft_key not in completed_ids:
                    completed_ids.append(draft_key)
            entry = {
                "itemId": pub_key,
                "completed": r.is_completed,
                "lastPositionSeconds": r.last_position_seconds,
                "furthestWatchedSeconds": r.furthest_watched_seconds,
                "eligibleViewingSeconds": r.eligible_viewing_seconds,
                "updatedAt": r.updated_at.isoformat() if r.updated_at else "",
            }
            items_progress[pub_key] = entry
            if draft_key and draft_key != pub_key:
                items_progress[draft_key] = {**entry, "itemId": draft_key}

            last_watched_item_id = draft_key or pub_key
            last_watched_lesson_title = pub_title_by_id.get(r.lesson_item_id, "")

        completed = completed_pub_count
        if completed >= total:
            completed = total
            percent = 100
        else:
            # Half-up integer rounding matching Math.round((completed / total) * 100), capped at 99
            percent = min(99, (completed * 100 + total // 2) // total)

    # Include completed refresher-only extra items (e.g. ITEM_...) stored on CourseAttempt
    raw_ref_done = getattr(attempt, "refresher_completed_item_ids_json", None)
    completed_ref_extra_ids: set[str] = set()
    if isinstance(raw_ref_done, list):
        for ref_item_id in raw_ref_done:
            ref_key = str(ref_item_id or "").strip()
            if not ref_key:
                continue
            completed_ref_extra_ids.add(ref_key)
            if ref_key not in completed_ids:
                completed_ids.append(ref_key)
            if ref_key not in items_progress:
                items_progress[ref_key] = {
                    "itemId": ref_key,
                    "completed": True,
                    "lastPositionSeconds": 0,
                    "furthestWatchedSeconds": 0,
                    "eligibleViewingSeconds": 0,
                    "updatedAt": "",
                }

    # When computing progress in Refresher context, base total/completed/percent strictly on refresher items
    if is_refresher:
        pub_ver = attempt.published_version
        cfg = getattr(pub_ver, "refresher_config_json", None)
        if isinstance(cfg, dict) and bool(cfg.get("enabled")):
            ch_cfg = cfg.get("chapters") if isinstance(cfg.get("chapters"), dict) else {}
            it_cfg = cfg.get("items") if isinstance(cfg.get("items"), dict) else {}
            visible_pub_ids: set[int] = set()
            for l_obj in pub_lessons:
                ch_entry = ch_cfg.get(str(l_obj.module_id))
                if isinstance(ch_entry, dict) and ch_entry.get("isVisible") is False:
                    continue
                it_entry = it_cfg.get(str(l_obj.id))
                if isinstance(it_entry, dict) and it_entry.get("isVisible") is False:
                    continue
                visible_pub_ids.add(l_obj.id)
            valid_extra_ids = _get_valid_refresher_extra_item_ids(pub_ver, pub_ver.course)
            completed_pub_set = {
                int(k)
                for k, v in items_progress.items()
                if str(k).isdigit() and v.get("completed") and int(k) in visible_pub_ids
            }
            total = len(visible_pub_ids) + len(valid_extra_ids)
            completed = len(completed_pub_set) + len(completed_ref_extra_ids & valid_extra_ids)
            if total == 0:
                percent = 0
            elif completed >= total:
                completed = total
                percent = 100
            else:
                percent = min(99, (completed * 100 + total // 2) // total)

    return {
        "attemptId": attempt.id,
        "publishedVersionId": attempt.published_version_id,
        "groupRenewalCycleId": attempt.group_renewal_cycle_id,
        "isSealed": attempt.is_sealed,
        "completedLessons": completed,
        "totalLessons": total,
        "progressPercent": percent,
        "percentage": percent,
        "completedItemIds": completed_ids,
        "itemsProgress": items_progress,
        "lastWatchedItemId": last_watched_item_id,
        "lastWatchedLessonTitle": last_watched_lesson_title,
    }


def _get_valid_refresher_extra_item_ids(published_version: PublishedCourseVersion, course: Course) -> set[str]:
    """Collect valid refresher-only extra item IDs from published version (or draft fallback)."""
    from apps.courses.models import CourseDraft

    ids: set[str] = set()
    configs: list[dict] = []
    if isinstance(getattr(published_version, "refresher_config_json", None), dict):
        configs.append(published_version.refresher_config_json)
    draft = CourseDraft.objects.filter(course=course).only("refresher_config_json").first()
    if draft is not None and isinstance(draft.refresher_config_json, dict):
        configs.append(draft.refresher_config_json)

    for cfg in configs:
        for ch in cfg.get("extraChapters") or []:
            if isinstance(ch, dict):
                for it in ch.get("items") or []:
                    if isinstance(it, dict) and it.get("id"):
                        ids.add(str(it["id"]).strip())
        extra_by_ch = cfg.get("extraItemsByChapter")
        if isinstance(extra_by_ch, dict):
            for items_list in extra_by_ch.values():
                if isinstance(items_list, list):
                    for it in items_list:
                        if isinstance(it, dict) and it.get("id"):
                            ids.add(str(it["id"]).strip())
    return ids


@transaction.atomic
def mark_refresher_extra_item_complete(
    *,
    user: User,
    course: Course,
    item_id: str,
) -> dict:
    """Persist completion of a refresher-only extra item (string ID like ITEM_...) on CourseAttempt."""
    clean_id = str(item_id or "").strip()
    attempt = get_active_attempt_for_user(user=user, course=course)
    # Track 4: Row-lock CourseAttempt (WITH (ROWLOCK, UPDLOCK)) to prevent JSON list lost updates
    attempt = CourseAttempt.objects.select_for_update().select_related("published_version").get(pk=attempt.pk)
    if attempt.is_sealed:
        raise LearningDomainError("ATTEMPT_SEALED", "هذه المحاولة مختومة ولا يمكن تعديلها.", status_code=409)

    valid_ids = _get_valid_refresher_extra_item_ids(attempt.published_version, course)
    if not clean_id or clean_id not in valid_ids:
        raise LearningDomainError("RESOURCE_NOT_FOUND", "العنصر التدريبي المطلوب غير موجود في النسخة التذكيرية.", status_code=404)

    existing = list(attempt.refresher_completed_item_ids_json or []) if isinstance(attempt.refresher_completed_item_ids_json, list) else []
    if clean_id not in existing:
        existing.append(clean_id)
        attempt.refresher_completed_item_ids_json = existing
        attempt.save(update_fields=["refresher_completed_item_ids_json"])

    return compute_course_progress(attempt, is_refresher=True)


@transaction.atomic
def enroll_user_in_course(
    *,
    actor: User,
    user: User,
    course: Course,
    source_type: str = "direct",
    training_group: TrainingGroup | None = None,
    group_renewal_cycle: GroupRenewalCycle | None = None,
    allow_privileged_source: bool = False,
) -> tuple[Enrollment, EnrollmentSourceGrant, CourseAttempt]:
    """Create or extend multi-source Enrollment + SourceGrant + active CourseAttempt."""
    if source_type not in {"direct", "group", "self:continued", "qr_code"}:
        raise LearningDomainError("INVALID_SOURCE_TYPE", "مصدر التسجيل غير صالح.")
    if (
        source_type in {"group", "qr_code"}
        and not allow_privileged_source
        and actor.id == user.id
        and actor.role_id not in {"developer", "super_admin", "admin", "assistant_admin"}
    ):
        raise LearningDomainError(
            "PERMISSION_DENIED",
            "مصدر التسجيل يتطلب تصريحاً إدارياً أو رمزاً معتمداً.",
            403,
        )
    if source_type == "group" and training_group is None:
        raise LearningDomainError("GROUP_REQUIRED", "يجب تحديد المجموعة التدريبية لمصدر التسجيل الجماعي.")
    if source_type != "group" and training_group is not None:
        raise LearningDomainError("UNEXPECTED_GROUP", "المجموعة التدريبية مسموحة فقط مع مصدر group.")

    latest_pub = (
        PublishedCourseVersion.objects.filter(course=course).order_by("-version_number").first()
    )
    if latest_pub is None:
        raise LearningDomainError(
            "COURSE_NOT_PUBLISHED",
            "لا يمكن التسجيل في دورة غير منشورة.",
            409,
        )

    from django.db import IntegrityError

    now = timezone.now()
    enrollment = Enrollment.objects.select_for_update().filter(user=user, course=course).first()
    if enrollment is None:
        try:
            with transaction.atomic():
                enrollment = Enrollment.objects.create(user=user, course=course, enrolled_at=now)
        except IntegrityError:
            enrollment = Enrollment.objects.select_for_update().get(user=user, course=course)

    grant, grant_created = EnrollmentSourceGrant.objects.get_or_create(
        enrollment=enrollment,
        source_type=source_type,
        training_group=training_group,
    )

    attempt = (
        CourseAttempt.objects.select_for_update()
        .filter(enrollment=enrollment, is_sealed=False, group_renewal_cycle=group_renewal_cycle)
        .order_by("-id")
        .first()
    )
    if attempt is None:
        attempt = CourseAttempt.objects.create(
            enrollment=enrollment,
            published_version=latest_pub,
            group_renewal_cycle=group_renewal_cycle,
            is_sealed=False,
        )

    record_audit_log(
        action="learning.enrolled",
        actor=actor,
        target_entity_type="Enrollment",
        target_entity_id=str(enrollment.id),
        details_snapshot={
            "userId": user.id,
            "courseId": course.id,
            "sourceType": source_type,
            "trainingGroupId": training_group.id if training_group else None,
        },
    )
    if grant_created and source_type == "direct" and actor.id != user.id:
        from apps.communications.services.communications_service import send_notification

        send_notification(
            user=user,
            title=f"تمت إضافتك إلى مقرر جديد: {course.title}",
            body=f"تم تسجيلك مباشرة في المقرر التدريبي «{course.title}». يمكنك البدء في استعراض المحتوى من قائمة مقرراتي.",
        )
    return enrollment, grant, attempt


@transaction.atomic
def reconcile_user_enrollments_on_org_change(*, actor: User, user: User) -> list[Course]:
    """Revoke non-group enrollments for targeted courses no longer matching user's org profile, and notify user."""
    from apps.communications.services.communications_service import send_notification
    from apps.courses.services.course_service import does_user_match_course_audience

    revoked_courses: list[Course] = []
    enrollments = (
        Enrollment.objects.filter(user=user, source_grants__isnull=False)
        .select_related("course")
        .distinct()
    )
    for enrollment in enrollments:
        course = enrollment.course
        if (getattr(course, "access_mode", "targeted") or "targeted") != "targeted":
            continue
        if does_user_match_course_audience(user, course):
            continue
        if enrollment.source_grants.filter(source_type="group").exists():
            continue

        deleted_count, _ = EnrollmentSourceGrant.objects.filter(enrollment=enrollment).exclude(
            source_type="group"
        ).delete()
        if deleted_count > 0:
            revoked_courses.append(course)
            send_notification(
                user=user,
                title=f"تم سحب صلاحية الوصول إلى مقرر: {course.title}",
                body=f"نظراً لتحديث بياناتك التنظيمية (الإدارة أو المسمى الوظيفي أو خط المترو)، تم إلغاء تسجيلك في المقرر «{course.title}» لأنه مخصص لفئة تنظيمية أخرى.",
            )
            record_audit_log(
                action="learning.enrollment_revoked_org_change",
                actor=actor,
                target_entity_type="Enrollment",
                target_entity_id=str(enrollment.id),
                details_snapshot={"userId": user.id, "courseId": course.id},
            )
    return revoked_courses


@transaction.atomic
def revoke_group_enrollment_grant(
    *,
    actor: User | None,
    user: User,
    course: Course,
    training_group: TrainingGroup,
    convert_to_self_continued: bool = False,
) -> dict:
    """D-07: Remove group grant (optionally convert to self:continued) while preserving all progress."""
    enrollment = Enrollment.objects.select_for_update().filter(user=user, course=course).first()
    if enrollment is None:
        raise LearningDomainError("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", 404)

    EnrollmentSourceGrant.objects.filter(
        enrollment=enrollment,
        source_type="group",
        training_group=training_group,
    ).delete()

    if convert_to_self_continued:
        EnrollmentSourceGrant.objects.get_or_create(
            enrollment=enrollment,
            source_type="self:continued",
            training_group=None,
        )

    remaining = EnrollmentSourceGrant.objects.filter(enrollment=enrollment).count()
    record_audit_log(
        action="learning.group_grant_revoked",
        actor=actor,
        target_entity_type="Enrollment",
        target_entity_id=str(enrollment.id),
        details_snapshot={
            "trainingGroupId": training_group.id,
            "convertToSelfContinued": convert_to_self_continued,
            "remainingGrants": remaining,
        },
    )
    return {
        "enrollmentId": enrollment.id,
        "remainingGrants": remaining,
        "hasActiveAccess": remaining > 0,
    }


def get_active_attempt_for_user(
    *,
    user: User,
    course: Course,
    attempt_id: int | None = None,
) -> CourseAttempt:
    """Resolve user's active CourseAttempt while enforcing EnrollmentSourceGrant access (D-07)."""
    enrollment = Enrollment.objects.filter(user=user, course=course).first()
    if enrollment is None:
        raise LearningDomainError("NOT_ENROLLED", "المستخدم غير مسجل في هذه الدورة.", 404)

    if not EnrollmentSourceGrant.objects.filter(enrollment=enrollment).exists():
        raise LearningDomainError(
            "ACCESS_REVOKED",
            "تم إيقاف صلاحية الوصول لهذه الدورة مع الاحتفاظ بسجلك التعليمي.",
            403,
        )

    qs = CourseAttempt.objects.filter(enrollment=enrollment)
    if attempt_id is not None:
        attempt = qs.filter(pk=attempt_id).first()
    else:
        attempt = qs.filter(is_sealed=False).order_by("-id").first() or qs.order_by("-id").first()

    if attempt is None:
        raise LearningDomainError("ATTEMPT_NOT_FOUND", "لا توجد محاولة تعلم متاحة لهذه الدورة.", 404)
    if attempt_id is None and not attempt.is_sealed:
        _sync_unsealed_attempt_to_latest_published_version(attempt, course)
    return attempt


@transaction.atomic
def start_new_attempt(
    *,
    actor: User | None,
    user: User,
    course: Course,
    group_renewal_cycle: GroupRenewalCycle | None = None,
) -> CourseAttempt:
    """D-06: Seal prior unsealed attempt(s) and start a fresh isolated CourseAttempt."""
    enrollment = Enrollment.objects.select_for_update().filter(user=user, course=course).first()
    if enrollment is None:
        raise LearningDomainError("NOT_ENROLLED", "المستخدم غير مسجل في هذه الدورة.", 404)

    latest_pub = PublishedCourseVersion.objects.filter(course=course).order_by("-version_number").first()
    if latest_pub is None:
        raise LearningDomainError("COURSE_NOT_PUBLISHED", "لا توجد نسخة منشورة من هذه الدورة.", 409)

    CourseAttempt.objects.filter(enrollment=enrollment, is_sealed=False).update(is_sealed=True)
    attempt = CourseAttempt.objects.create(
        enrollment=enrollment,
        published_version=latest_pub,
        group_renewal_cycle=group_renewal_cycle,
        is_sealed=False,
    )
    record_audit_log(
        action="learning.attempt_started",
        actor=actor,
        target_entity_type="CourseAttempt",
        target_entity_id=str(attempt.id),
        details_snapshot={"enrollmentId": enrollment.id, "publishedVersionId": latest_pub.id},
    )
    return attempt


def _lock_attempt_and_lesson(
    *,
    user: User,
    course: Course,
    lesson_item_id: int,
) -> tuple[CourseAttempt, LessonItem]:
    enrollment = Enrollment.objects.select_for_update().filter(user=user, course=course).first()
    if enrollment is None:
        raise LearningDomainError("NOT_ENROLLED", "المستخدم غير مسجل في هذه الدورة.", 404)
    if not EnrollmentSourceGrant.objects.filter(enrollment=enrollment).exists():
        raise LearningDomainError("ACCESS_REVOKED", "تم إيقاف صلاحية الوصول لهذه الدورة.", 403)

    attempt = (
        CourseAttempt.objects.select_for_update()
        .filter(enrollment=enrollment, is_sealed=False)
        .order_by("-id")
        .first()
    )
    if attempt is None:
        raise LearningDomainError("ATTEMPT_SEALED", "لا توجد محاولة نشطة غير مختومة لهذه الدورة.", 409)

    _sync_unsealed_attempt_to_latest_published_version(attempt, course)

    lesson = LessonItem.objects.filter(
        pk=lesson_item_id,
        module__published_version_id=attempt.published_version_id,
    ).first()
    if lesson is None:
        draft_lesson = (
            LessonItem.objects.select_related("module")
            .filter(pk=lesson_item_id, module__course_draft__course=course)
            .first()
            or LessonItem.objects.select_related("module")
            .filter(pk=lesson_item_id, module__published_version__course=course)
            .first()
        )
        if draft_lesson is not None:
            pub_lessons = list(
                LessonItem.objects.select_related("module")
                .filter(module__published_version_id=attempt.published_version_id)
                .order_by("module__sort_order", "module__id", "sort_order", "id")
            )
            src_lessons = list(
                LessonItem.objects.select_related("module")
                .filter(
                    module__course_draft_id=draft_lesson.module.course_draft_id
                    if draft_lesson.module.course_draft_id is not None
                    else None,
                    module__published_version_id=draft_lesson.module.published_version_id
                    if draft_lesson.module.published_version_id is not None
                    else None,
                )
                .order_by("module__sort_order", "module__id", "sort_order", "id")
            )
            pub_ord = _build_ordinal_position_map(pub_lessons)
            src_ord = _build_ordinal_position_map(src_lessons)
            src_id_to_ord = {item.id: pos for pos, item in src_ord.items()}
            target_ord = src_id_to_ord.get(draft_lesson.id)

            lesson = (
                (pub_ord.get(target_ord) if target_ord is not None else None)
                or LessonItem.objects.filter(
                    module__published_version_id=attempt.published_version_id,
                    module__sort_order=draft_lesson.module.sort_order,
                    sort_order=draft_lesson.sort_order,
                ).first()
                or LessonItem.objects.filter(
                    module__published_version_id=attempt.published_version_id,
                    title=draft_lesson.title,
                ).first()
            )
            if lesson is None and draft_lesson.module.course_draft_id is not None:
                target_mod = (
                    Module.objects.filter(
                        published_version_id=attempt.published_version_id,
                        sort_order=draft_lesson.module.sort_order,
                    ).first()
                    or Module.objects.filter(
                        published_version_id=attempt.published_version_id,
                        title=draft_lesson.module.title,
                    ).first()
                )
                if target_mod is None:
                    target_mod = Module.objects.create(
                        published_version_id=attempt.published_version_id,
                        title=draft_lesson.module.title,
                        sort_order=draft_lesson.module.sort_order,
                    )
                lesson = LessonItem.objects.create(
                    module=target_mod,
                    title=draft_lesson.title,
                    description=draft_lesson.description or "",
                    lesson_type=draft_lesson.lesson_type,
                    sort_order=draft_lesson.sort_order,
                    external_video_url=draft_lesson.external_video_url,
                    duration_seconds=draft_lesson.duration_seconds,
                    download_policy=draft_lesson.download_policy,
                )
    if lesson is None:
        raise LearningDomainError("LESSON_NOT_IN_ATTEMPT", "الدرس غير موجود في نسخة المحاولة الحالية.", 404)
    return attempt, lesson


@transaction.atomic
def record_lesson_activity(
    *,
    user: User,
    course: Course,
    lesson_item_id: int,
    last_position_seconds: int = 0,
    furthest_watched_seconds: int = 0,
    eligible_delta_seconds: int = 0,
    increment_watch_count: bool = False,
) -> tuple[LessonProgress, dict]:
    """Record playback telemetry on active CourseAttempt without inventing completion thresholds."""
    if min(last_position_seconds, furthest_watched_seconds, eligible_delta_seconds) < 0:
        raise LearningDomainError("INVALID_TELEMETRY", "قيم التقدم الزمني يجب أن تكون غير سالبة.")

    attempt, lesson = _lock_attempt_and_lesson(user=user, course=course, lesson_item_id=lesson_item_id)
    now = timezone.now()
    lp = (
        LessonProgress.objects.select_for_update()
        .filter(course_attempt=attempt, lesson_item=lesson)
        .first()
    )
    if lp is None:
        lp = LessonProgress.objects.create(
            course_attempt=attempt,
            lesson_item=lesson,
            is_completed=False,
            last_position_seconds=last_position_seconds,
            furthest_watched_seconds=max(last_position_seconds, furthest_watched_seconds),
            eligible_viewing_seconds=eligible_delta_seconds,
            watch_count=1 if increment_watch_count else 0,
            updated_at=now,
        )
    else:
        if last_position_seconds > 0 or lp.last_position_seconds == 0:
            lp.last_position_seconds = last_position_seconds
        lp.furthest_watched_seconds = max(lp.furthest_watched_seconds, furthest_watched_seconds, last_position_seconds)
        lp.eligible_viewing_seconds += eligible_delta_seconds
        if increment_watch_count:
            lp.watch_count += 1
        lp.updated_at = now
        lp.save(
            update_fields=[
                "last_position_seconds",
                "furthest_watched_seconds",
                "eligible_viewing_seconds",
                "watch_count",
                "updated_at",
            ]
        )
    progress = compute_course_progress(attempt)
    if progress["totalLessons"] > 0 and progress["progressPercent"] == 100 and not attempt.is_sealed:
        attempt.is_sealed = True
        attempt.save(update_fields=["is_sealed"])
    return lp, progress


@transaction.atomic
def mark_lesson_complete(
    *,
    user: User,
    course: Course,
    lesson_item_id: int,
) -> tuple[LessonProgress, dict]:
    """Explicitly mark a non-quiz LessonItem completed inside the active CourseAttempt (BUG-010/012)."""
    from apps.courses.models import QuizDefinition

    attempt, lesson = _lock_attempt_and_lesson(user=user, course=course, lesson_item_id=lesson_item_id)
    if lesson.lesson_type == "quiz" or QuizDefinition.objects.filter(lesson_item=lesson).exists():
        raise LearningDomainError(
            "QUIZ_COMPLETION_REQUIRED",
            "لا يمكن إكمال درس الاختبار مباشرة؛ يجب اجتياز الاختبار عبر تقديم الإجابات.",
            400,
        )
    now = timezone.now()
    lp = (
        LessonProgress.objects.select_for_update()
        .filter(course_attempt=attempt, lesson_item=lesson)
        .first()
    )
    if lp is None:
        lp = LessonProgress.objects.create(
            course_attempt=attempt,
            lesson_item=lesson,
            is_completed=True,
            updated_at=now,
        )
    elif not lp.is_completed:
        lp.is_completed = True
        lp.updated_at = now
        lp.save(update_fields=["is_completed", "updated_at"])
    progress = compute_course_progress(attempt)
    if progress["totalLessons"] > 0 and progress["progressPercent"] == 100 and not attempt.is_sealed:
        attempt.is_sealed = True
        attempt.save(update_fields=["is_sealed"])
    return lp, progress

