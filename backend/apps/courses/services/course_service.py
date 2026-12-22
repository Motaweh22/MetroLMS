"""Courses, curriculum draft/publish, review & comment domain services."""
from __future__ import annotations

from decimal import Decimal, InvalidOperation
import secrets
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Max
from django.utils import timezone

from apps.courses.models import (
    Course,
    CourseAssistantLecturer,
    CourseAudienceDepartment,
    CourseAudienceJobTitle,
    CourseAudienceMetroLine,
    CourseComment,
    CourseCommentReport,
    CourseDraft,
    CourseQrCode,
    CourseReviewSubmission,
    LessonItem,
    Module,
    PublishedCourseVersion,
    QuizDefinition,
    StagedAdminEdit,
    WorkingNote,
)
from apps.governance.services.governance_service import record_audit_log
from apps.identity.models import User
from apps.organization.models import UserOrganizationalDepartment
from shared.validators import (
    normalize_nfc_preserve_whitespace,
    normalize_nfc_stripped,
    normalize_optional_url,
    validate_https_url,
    validate_non_empty_text,
)


class CourseDomainError(Exception):
    """Domain validation or conflict error in apps.courses."""

    def __init__(self, code: str, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


def can_edit_course_draft(actor: User, course: Course) -> bool:
    """Enforce TR-C2-02: assistant_admin gets no implicit draft edit permission."""
    if actor.role_id in {"developer", "super_admin", "admin"}:
        return True
    if course.primary_lecturer_id == actor.id:
        return True
    return CourseAssistantLecturer.objects.filter(course=course, user=actor).exists()


@transaction.atomic
def create_course(
    *,
    actor: User,
    title: str,
    course_type: str,
    primary_lecturer: User,
    description: str | None = None,
    main_course: Course | None = None,
) -> Course:
    """Create Course + initial CourseDraft, enforcing TR-C2-01 terminal-child invariant."""
    norm_title = normalize_nfc_stripped(title)
    validate_non_empty_text(norm_title)
    norm_desc = normalize_nfc_preserve_whitespace(description) if description is not None else None

    if course_type == "main":
        if main_course is not None:
            raise CourseDomainError("INVALID_MAIN_COURSE", "الدورة الرئيسية لا ترتبط بدورة أصلية.")
    elif course_type == "reminder":
        if main_course is None:
            raise CourseDomainError("MAIN_COURSE_REQUIRED", "الدورة التذكيرية يجب أن ترتبط بدورة رئيسية.")
        if main_course.course_type != "main":
            raise CourseDomainError(
                "REMINDER_CHAIN_PROHIBITED",
                "لا يمكن ربط دورة تذكيرية بدورة تذكيرية أخرى (TR-C2-01).",
                status_code=409,
            )
    else:
        raise CourseDomainError("INVALID_COURSE_TYPE", "نوع الدورة غير صالح.")

    now = timezone.now()
    course = Course.objects.create(
        title=norm_title,
        description=norm_desc,
        course_type=course_type,
        main_course=main_course,
        primary_lecturer=primary_lecturer,
        lifecycle_status="Draft",
        created_by_user=actor,
        created_at=now,
        updated_at=now,
    )
    CourseDraft.objects.create(
        course=course,
        title_snapshot=norm_title,
        updated_at=now,
        updated_by_user=actor,
    )
    record_audit_log(
        action="course.created",
        actor=actor,
        target_entity_type="Course",
        target_entity_id=str(course.id),
        details_snapshot={"courseType": course_type},
    )
    return course


def _remap_refresher_config_ids(
    raw_config: dict[str, Any] | None,
    chapter_id_map: dict[str, str],
    item_id_map: dict[str, str],
) -> dict[str, Any] | None:
    """Remap chapter/item IDs inside refresher_config_json after Module/LessonItem recreation."""
    if not isinstance(raw_config, dict):
        return raw_config
    import copy

    remapped = copy.deepcopy(raw_config)

    raw_chapters = remapped.get("chapters")
    if isinstance(raw_chapters, dict):
        next_chapters: dict[str, Any] = {}
        for old_cid, entry in raw_chapters.items():
            new_cid = chapter_id_map.get(str(old_cid), str(old_cid))
            if isinstance(entry, dict):
                updated_entry = dict(entry)
                updated_entry["chapterId"] = new_cid
                next_chapters[new_cid] = updated_entry
            else:
                next_chapters[new_cid] = entry
        remapped["chapters"] = next_chapters

    raw_items = remapped.get("items")
    if isinstance(raw_items, dict):
        next_items: dict[str, Any] = {}
        for old_iid, entry in raw_items.items():
            new_iid = item_id_map.get(str(old_iid), str(old_iid))
            if isinstance(entry, dict):
                updated_entry = dict(entry)
                updated_entry["itemId"] = new_iid
                next_items[new_iid] = updated_entry
            else:
                next_items[new_iid] = entry
        remapped["items"] = next_items

    raw_ch_order = remapped.get("chapterOrder")
    if isinstance(raw_ch_order, list):
        remapped["chapterOrder"] = [
            chapter_id_map.get(str(cid), str(cid)) for cid in raw_ch_order
        ]

    raw_extra_by_ch = remapped.get("extraItemsByChapter")
    if isinstance(raw_extra_by_ch, dict):
        next_extra_by_ch: dict[str, Any] = {}
        for old_cid, items_list in raw_extra_by_ch.items():
            new_cid = chapter_id_map.get(str(old_cid), str(old_cid))
            next_extra_by_ch[new_cid] = items_list
        remapped["extraItemsByChapter"] = next_extra_by_ch

    raw_item_order = remapped.get("itemOrderByChapter")
    if isinstance(raw_item_order, dict):
        next_item_order: dict[str, Any] = {}
        for old_cid, item_ids in raw_item_order.items():
            new_cid = chapter_id_map.get(str(old_cid), str(old_cid))
            if isinstance(item_ids, list):
                next_item_order[new_cid] = [
                    item_id_map.get(str(iid), str(iid)) for iid in item_ids
                ]
            else:
                next_item_order[new_cid] = item_ids
        remapped["itemOrderByChapter"] = next_item_order

    return remapped


@transaction.atomic
def save_course_draft(
    *,
    actor: User,
    course: Course,
    title_snapshot: str,
    modules_payload: list[dict[str, Any]],
    thumbnail_asset_id: int | None = None,
    refresher_config: dict[str, Any] | None = None,
    course_zip_policy: str | None = None,
    cover_type: str | None = None,
    cover_color: str | None = None,
) -> CourseDraft:
    """Replace mutable CourseDraft curriculum structure cleanly (Rule B)."""
    # Track 4: Lock parent Course row (SQL Server WITH (ROWLOCK, UPDLOCK)) to serialize
    # concurrent draft saves and review publishing without deadlock or partial snapshots.
    course = Course.objects.select_for_update().get(pk=course.pk)
    if not can_edit_course_draft(actor, course):
        raise CourseDomainError("PERMISSION_DENIED", "غير مصرح لك بتعديل منهج هذه الدورة.", status_code=403)

    norm_title = normalize_nfc_stripped(title_snapshot)
    try:
        validate_non_empty_text(norm_title)
    except DjangoValidationError as exc:
        raise CourseDomainError("VALIDATION_ERROR", "عنوان الدورة مطلوب.", status_code=400) from exc
    now = timezone.now()

    if course.lifecycle_status == "Archived":
        raise CourseDomainError("COURSE_ARCHIVED", "لا يمكن تعديل مسودة دورة مؤرشفة.", status_code=409)
    if (
        actor.role_id not in {"developer", "super_admin", "admin"}
        and CourseReviewSubmission.objects.filter(course=course, review_status="Pending").exists()
    ):
        raise CourseDomainError(
            "COURSE_IN_REVIEW",
            "المقرر قيد المراجعة حالياً ولا يمكن تعديل مسودته حتى صدور قرار المراجعة.",
            status_code=409,
        )

    defaults: dict[str, Any] = {
        "title_snapshot": norm_title,
        "updated_at": now,
        "updated_by_user": actor,
        "updated_by_tombstone": None,
    }
    if refresher_config is not None:
        defaults["refresher_config_json"] = refresher_config
    if isinstance(course_zip_policy, str) and course_zip_policy in {
        "disabled",
        "immediate",
        "after_course_completion",
    }:
        defaults["course_zip_policy"] = course_zip_policy
    if isinstance(cover_type, str) and cover_type in {"image", "color", "default"}:
        defaults["cover_type"] = cover_type
    if cover_color is not None:
        import re as _re_color

        cleaned_color = str(cover_color).strip()
        if not cleaned_color:
            defaults["cover_color"] = None
        elif _re_color.match(r"^#[0-9A-Fa-f]{3,8}$", cleaned_color):
            defaults["cover_color"] = cleaned_color.upper()
    elif defaults.get("cover_type") == "color":
        existing_draft = CourseDraft.objects.filter(course=course).only("cover_color").first()
        if not (existing_draft and existing_draft.cover_color):
            defaults["cover_color"] = "#003366"

    draft, _ = CourseDraft.objects.update_or_create(
        course=course,
        defaults=defaults,
    )

    # Clear existing draft modules -> quizzes -> lessons -> modules & draft media refs (ON DELETE NO ACTION)
    from apps.media.models import MediaAsset, MediaContentReference
    from apps.media.services.media_service import is_actor_authorized_for_media_asset

    def _get_authorized_asset_or_raise(asset_id: int) -> MediaAsset | None:
        candidate = MediaAsset.objects.filter(pk=asset_id).first()
        if candidate is None:
            return None
        if not is_actor_authorized_for_media_asset(actor, candidate, course_draft=draft):
            raise CourseDomainError(
                "PERMISSION_DENIED",
                "غير مصرح لك بإرفاق ملف وسائط لا تملكه أو لا يتبع هذا المقرر.",
                status_code=403,
            )
        return candidate

    MediaContentReference.objects.filter(course_draft=draft).delete()
    if thumbnail_asset_id is not None:
        cover_asset = _get_authorized_asset_or_raise(int(thumbnail_asset_id))
        if cover_asset is not None:
            MediaContentReference.objects.create(
                media_asset=cover_asset,
                course_draft=draft,
                title="__course_cover__",
                is_visible=True,
            )
    old_modules = list(Module.objects.filter(course_draft=draft).values_list("id", flat=True))
    if old_modules:
        old_lessons = list(LessonItem.objects.filter(module_id__in=old_modules).values_list("id", flat=True))
        if old_lessons:
            QuizDefinition.objects.filter(lesson_item_id__in=old_lessons).delete()
            LessonItem.objects.filter(id__in=old_lessons).delete()
        Module.objects.filter(id__in=old_modules).delete()

    def _safe_non_neg_int(val: Any, default: int = 0) -> int:
        try:
            parsed = int(float(str(val).strip()))
            return parsed if parsed >= 0 else default
        except (TypeError, ValueError):
            return default

    def _parse_duration_val(item_dict: dict[str, Any]) -> int:
        raw_sec = item_dict.get("durationSeconds")
        parsed_sec = _safe_non_neg_int(raw_sec, 0)
        if parsed_sec > 0:
            return parsed_sec
        raw_str = str(item_dict.get("duration") or "").strip()
        if not raw_str:
            return 0
        if raw_str.isdigit():
            return max(0, int(raw_str))
        parts = raw_str.split(":")
        if all(p.isdigit() for p in parts):
            if len(parts) == 2:
                return max(0, int(parts[0]) * 60 + int(parts[1]))
            if len(parts) == 3:
                return max(0, int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2]))
        return 0

    chapter_id_map: dict[str, str] = {}
    item_id_map: dict[str, str] = {}

    for m_idx, m_data in enumerate(modules_payload):
        if not isinstance(m_data, dict):
            continue
        m_title = normalize_nfc_stripped(str(m_data.get("title", "")))
        try:
            validate_non_empty_text(m_title)
        except DjangoValidationError as exc:
            raise CourseDomainError("VALIDATION_ERROR", "عنوان الوحدة/الفصل لا يمكن أن يكون فارغاً.", status_code=400) from exc
        old_mod_id = str(m_data.get("id") or "").strip()
        mod = Module.objects.create(
            course_draft=draft,
            title=m_title,
            sort_order=_safe_non_neg_int(m_data.get("sortOrder"), m_idx),
        )
        if old_mod_id:
            chapter_id_map[old_mod_id] = str(mod.id)
        lessons_list = m_data.get("lessons") if m_data.get("lessons") is not None else m_data.get("items", [])
        if not isinstance(lessons_list, list):
            lessons_list = []
        for l_idx, l_data in enumerate(lessons_list):
            if not isinstance(l_data, dict):
                continue
            l_title = normalize_nfc_stripped(str(l_data.get("title", "")))
            try:
                validate_non_empty_text(l_title)
            except DjangoValidationError as exc:
                raise CourseDomainError("VALIDATION_ERROR", "عنوان الدرس لا يمكن أن يكون فارغاً.", status_code=400) from exc
            raw_ext = (
                l_data.get("externalVideoUrl")
                or l_data.get("externalUrl")
                or l_data.get("videoUrl")
            )
            if not raw_ext and isinstance(l_data.get("url"), str) and l_data["url"].startswith("https://"):
                raw_ext = l_data["url"]
            if isinstance(raw_ext, str) and raw_ext.startswith("blob:"):
                raw_ext = None
            ext_url = normalize_optional_url(raw_ext)
            if ext_url:
                try:
                    validate_https_url(ext_url)
                except DjangoValidationError as exc:
                    raise CourseDomainError(
                        "INVALID_URL",
                        "الرابط الخارجي يجب أن يكون رابط HTTPS صالحاً.",
                        status_code=400,
                    ) from exc
            raw_dl = str(l_data.get("downloadPolicy") or ("immediate" if l_data.get("canDownload") else "never")).strip()
            dl_policy = (
                raw_dl
                if raw_dl in {"immediate", "after_item_completion", "after_course_completion", "never"}
                else "never"
            )
            raw_lesson_desc = l_data.get("description")
            lesson_desc = (
                normalize_nfc_preserve_whitespace(str(raw_lesson_desc)).strip()
                if raw_lesson_desc is not None
                else ""
            )
            old_lesson_id = str(l_data.get("id") or "").strip()
            raw_ext_res = l_data.get("externalResources")
            lesson_ext_res = raw_ext_res if isinstance(raw_ext_res, list) else None
            raw_comp_pol = l_data.get("completionPolicy")
            lesson_comp_pol = raw_comp_pol if isinstance(raw_comp_pol, dict) else None
            lesson = LessonItem.objects.create(
                module=mod,
                title=l_title,
                description=lesson_desc,
                lesson_type=str(l_data.get("lessonType") or l_data.get("type") or "video")[:32],
                sort_order=_safe_non_neg_int(l_data.get("sortOrder"), l_idx),
                external_video_url=ext_url,
                duration_seconds=_parse_duration_val(l_data),
                download_policy=dl_policy,
                external_resources_json=lesson_ext_res,
                completion_policy_json=lesson_comp_pol,
            )
            if old_lesson_id:
                item_id_map[old_lesson_id] = str(lesson.id)
            raw_media_id = l_data.get("mediaId") or l_data.get("mediaAssetId")
            asset = None
            if raw_media_id is not None and str(raw_media_id).isdigit():
                asset = _get_authorized_asset_or_raise(int(raw_media_id))
            if asset is None and isinstance(l_data.get("url"), str):
                import re as _re

                m_asset = _re.search(r"/api/media/assets/(\d+)/stream", l_data["url"])
                if m_asset:
                    asset = _get_authorized_asset_or_raise(int(m_asset.group(1)))
                elif l_data.get("mediaReferenceId") and str(l_data["mediaReferenceId"]).isdigit():
                    prev_ref = (
                        MediaContentReference.objects.filter(pk=int(l_data["mediaReferenceId"]))
                        .select_related("media_asset", "course_draft", "published_version")
                        .first()
                    )
                    if prev_ref is not None:
                        belongs_to_course = (
                            (prev_ref.course_draft is not None and prev_ref.course_draft.course_id == course.id)
                            or (
                                prev_ref.published_version is not None
                                and prev_ref.published_version.course_id == course.id
                            )
                        )
                        if not belongs_to_course and not is_actor_authorized_for_media_asset(
                            actor, prev_ref.media_asset, course_draft=draft
                        ):
                            raise CourseDomainError(
                                "PERMISSION_DENIED",
                                "غير مصرح لك بإرفاق مرجع وسائط لا يتبع هذا المقرر.",
                                status_code=403,
                            )
                        asset = prev_ref.media_asset
            if asset is not None:
                MediaContentReference.objects.create(
                    media_asset=asset,
                    course_draft=draft,
                    title=l_title,
                    is_visible=True,
                )
            quiz_data = l_data.get("quiz")
            if isinstance(quiz_data, dict):
                try:
                    ps = Decimal(str(quiz_data.get("passingScore", "70.00") or "70.00"))
                except (InvalidOperation, ValueError, TypeError):
                    ps = Decimal("70.00")
                if ps < Decimal("0") or ps > Decimal("100"):
                    raise CourseDomainError(
                        "VALIDATION_ERROR",
                        "درجة النجاح في الاختبار يجب أن تكون بين 0 و 100.",
                        status_code=400,
                    )
                QuizDefinition.objects.create(
                    lesson_item=lesson,
                    questions_json=quiz_data.get("questions", []) if isinstance(quiz_data.get("questions"), list) else [],
                    passing_score=ps,
                )

    # Remap chapter/item IDs inside refresher_config_json to the newly persisted Module/LessonItem IDs
    if isinstance(draft.refresher_config_json, dict) and (chapter_id_map or item_id_map):
        draft.refresher_config_json = _remap_refresher_config_ids(
            draft.refresher_config_json, chapter_id_map, item_id_map
        )
        draft.save(update_fields=["refresher_config_json"])

    # Register MediaContentReference for any media uploaded in refresher-only items/chapters
    effective_refresher = draft.refresher_config_json if isinstance(draft.refresher_config_json, dict) else {}
    refresher_items_to_ref: list[dict[str, Any]] = []
    for r_ch in effective_refresher.get("extraChapters", []) or []:
        if isinstance(r_ch, dict):
            refresher_items_to_ref.extend(
                [it for it in (r_ch.get("items") or []) if isinstance(it, dict)]
            )
    extra_by_ch = effective_refresher.get("extraItemsByChapter") or {}
    if isinstance(extra_by_ch, dict):
        for r_items in extra_by_ch.values():
            if isinstance(r_items, list):
                refresher_items_to_ref.extend([it for it in r_items if isinstance(it, dict)])

    for r_item in refresher_items_to_ref:
        raw_media_id = r_item.get("mediaId") or r_item.get("mediaAssetId")
        r_item_id = str(r_item.get("id") or "").strip()
        if raw_media_id is not None and str(raw_media_id).isdigit() and r_item_id:
            asset = _get_authorized_asset_or_raise(int(raw_media_id))
            if asset is not None:
                MediaContentReference.objects.create(
                    media_asset=asset,
                    course_draft=draft,
                    title=f"__refresher__{r_item_id}",
                    is_visible=True,
                )
    return draft


@transaction.atomic
def submit_course_for_review(*, actor: User, course: Course) -> CourseReviewSubmission:
    """Submit Course for review (OD-PF-07 non-empty description gate & OD-PF-03-B)."""
    course = Course.objects.select_for_update().get(pk=course.pk)
    if not can_edit_course_draft(actor, course):
        raise CourseDomainError("PERMISSION_DENIED", "غير مصرح لك بتقديم هذه الدورة للمراجعة.", status_code=403)
    if not course.description or not course.description.strip():
        raise CourseDomainError(
            "DESCRIPTION_REQUIRED_FOR_REVIEW",
            "وصف الدورة مطلوب قبل إرسالها للمراجعة.",
            status_code=400,
        )
    if CourseReviewSubmission.objects.filter(course=course, review_status="Pending").exists():
        raise CourseDomainError(
            "REVIEW_ALREADY_PENDING",
            "يوجد طلب مراجعة قيد الانتظار لهذه الدورة بالفعل.",
            status_code=409,
        )

    now = timezone.now()
    submission = CourseReviewSubmission.objects.create(
        course=course,
        submitted_by_user=actor,
        review_status="Pending",
        submitted_at=now,
    )
    # OD-PF-03-B: Keep Published courses Published during update review
    if course.lifecycle_status == "Draft":
        course.lifecycle_status = "InReview"
        course.updated_at = now
        course.save(update_fields=["lifecycle_status", "updated_at"])

    is_resubmit = CourseReviewSubmission.objects.filter(course=course).exclude(pk=submission.pk).exists()
    record_audit_log(
        action="course.review_submitted",
        actor=actor,
        target_entity_type="CourseReviewSubmission",
        target_entity_id=str(submission.id),
        details_snapshot={
            "courseId": course.id,
            "submissionId": submission.id,
            "actorName": actor.full_name,
            "auditAction": "resubmitted" if is_resubmit else "submitted",
            "summary": "تمت إعادة إرسال المقرر للمراجعة والاعتماد." if is_resubmit else "تم إرسال المقرر للمراجعة والاعتماد.",
        },
    )
    return submission


@transaction.atomic
def decide_course_review(
    *,
    reviewer: User,
    submission: CourseReviewSubmission,
    decision: str,
    note_body: str | None = None,
) -> tuple[CourseReviewSubmission, PublishedCourseVersion | None]:
    """Approve & publish immutable PublishedCourseVersion, or return for revision."""
    # Track 4: Lock Course FIRST then CourseReviewSubmission (parent -> child lock order)
    # to serialize concurrent approvals, prevent duplicate version_number IntegrityError,
    # and avoid deadlock cycles with save_course_draft / submit_course_for_review.
    course = Course.objects.select_for_update().get(pk=submission.course_id)
    submission = CourseReviewSubmission.objects.select_for_update().get(pk=submission.pk)
    if submission.review_status != "Pending":
        raise CourseDomainError("ALREADY_DECIDED", "تم البت في طلب المراجعة هذا بالفعل.", status_code=409)

    now = timezone.now()
    submission.reviewed_by_user = reviewer
    submission.decided_at = now

    if note_body is not None and note_body.strip():
        WorkingNote.objects.create(
            submission=submission,
            note_body=normalize_nfc_preserve_whitespace(note_body),
            created_at=now,
        )

    if decision == "return":
        submission.review_status = "ReturnedForRevision"
        submission.save(update_fields=["review_status", "reviewed_by_user", "decided_at"])
        course = submission.course
        # OD-PF-03-B: Keep Published courses Published; return InReview courses to Draft for editing
        if course.lifecycle_status in {"InReview", "PendingReview"}:
            course.lifecycle_status = "Draft"
            course.updated_at = now
            course.save(update_fields=["lifecycle_status", "updated_at"])
        return submission, None

    if decision != "approve":
        raise CourseDomainError("INVALID_DECISION", "يجب أن يكون القرار approve أو return.")

    submission.review_status = "Approved"
    submission.save(update_fields=["review_status", "reviewed_by_user", "decided_at"])

    course = submission.course
    draft = CourseDraft.objects.filter(course=course).first()
    max_ver = PublishedCourseVersion.objects.filter(course=course).aggregate(m=Max("version_number"))["m"] or 0
    pub_ver = PublishedCourseVersion.objects.create(
        course=course,
        version_number=max_ver + 1,
        course_zip_policy=draft.course_zip_policy if draft is not None else "disabled",
        refresher_config_json=draft.refresher_config_json if draft is not None else None,
        cover_type=draft.cover_type if draft is not None else None,
        cover_color=draft.cover_color if draft is not None else None,
        published_at=now,
        published_by_user=reviewer,
    )

    # Snapshot CourseDraft -> PublishedCourseVersion (Rule B)
    if draft is not None:
        pub_chapter_id_map: dict[str, str] = {}
        pub_item_id_map: dict[str, str] = {}
        for mod in Module.objects.filter(course_draft=draft).order_by("sort_order", "id"):
            pub_mod = Module.objects.create(
                published_version=pub_ver,
                title=mod.title,
                sort_order=mod.sort_order,
            )
            pub_chapter_id_map[str(mod.id)] = str(pub_mod.id)
            for lesson in LessonItem.objects.filter(module=mod).order_by("sort_order", "id"):
                pub_lesson = LessonItem.objects.create(
                    module=pub_mod,
                    title=lesson.title,
                    description=lesson.description or "",
                    lesson_type=lesson.lesson_type,
                    sort_order=lesson.sort_order,
                    external_video_url=lesson.external_video_url,
                    duration_seconds=lesson.duration_seconds,
                    download_policy=lesson.download_policy,
                    external_resources_json=lesson.external_resources_json,
                    completion_policy_json=lesson.completion_policy_json,
                )
                pub_item_id_map[str(lesson.id)] = str(pub_lesson.id)
                quiz = QuizDefinition.objects.filter(lesson_item=lesson).first()
                if quiz is not None:
                    QuizDefinition.objects.create(
                        lesson_item=pub_lesson,
                        questions_json=quiz.questions_json,
                        passing_score=quiz.passing_score,
                    )
        if isinstance(pub_ver.refresher_config_json, dict) and (pub_chapter_id_map or pub_item_id_map):
            pub_ver.refresher_config_json = _remap_refresher_config_ids(
                pub_ver.refresher_config_json, pub_chapter_id_map, pub_item_id_map
            )
            pub_ver.save(update_fields=["refresher_config_json"])
        from apps.media.models import MediaContentReference

        for d_ref in MediaContentReference.objects.filter(course_draft=draft, detached_at__isnull=True):
            MediaContentReference.objects.create(
                media_asset=d_ref.media_asset,
                published_version=pub_ver,
                title=d_ref.title,
                is_visible=d_ref.is_visible,
            )

    course.lifecycle_status = "Published"
    if draft is not None:
        course.title = draft.title_snapshot
    course.updated_at = now
    course.save(update_fields=["lifecycle_status", "title", "updated_at"])

    record_audit_log(
        action="course.published",
        actor=reviewer,
        target_entity_type="PublishedCourseVersion",
        target_entity_id=str(pub_ver.id),
        details_snapshot={"courseId": course.id, "versionNumber": pub_ver.version_number},
    )
    course_id = course.id
    transaction.on_commit(lambda: _cleanup_superseded_media_on_publish(course_id))
    transaction.on_commit(lambda: _notify_eligible_trainees_on_publish_by_id(course_id))
    return submission, pub_ver


def _cleanup_superseded_media_on_publish(course_id: int) -> tuple[int, int]:
    """Purge media files from superseded published versions that are no longer in the latest version or draft."""
    from apps.media.services.media_service import purge_unreferenced_media_for_course

    return purge_unreferenced_media_for_course(
        course_id,
        prune_superseded_versions=True,
    )


def _notify_eligible_trainees_on_publish_by_id(course_id: int) -> int:
    course = Course.objects.filter(pk=course_id).first()
    if course is None:
        return 0
    return _notify_eligible_trainees_on_publish(course)


def _notify_eligible_trainees_on_publish(course: Course) -> int:
    """Send NotificationItem to eligible active trainees when a non-hidden course is published."""
    access_mode = getattr(course, "access_mode", "targeted") or "targeted"
    if access_mode == "hidden":
        return 0

    from apps.communications.models import NotificationItem
    from shared.db import chunked_unique_values

    active_trainees = User.objects.filter(role_id="trainee", status="Active").only(
        "id", "metro_line_id", "registration_type"
    )
    if access_mode == "all_trainees":
        recipients = list(active_trainees)
    else:
        recipients = [u for u in active_trainees if is_course_visible_to_trainee(u, course)]

    if not recipients:
        return 0

    title = f"مقرر تدريبي جديد متاح لك: {course.title}"
    body = f"أصبح المقرر التدريبي «{course.title}» متاحاً الآن في كتالوج المقررات ضمن الفئة المستهدفة الخاصة بك."
    recipient_ids = [u.id for u in recipients]
    existing_user_ids: set[int] = set()
    for id_chunk in chunked_unique_values(recipient_ids):
        existing_user_ids.update(
            NotificationItem.objects.filter(user_id__in=id_chunk, title=title).values_list("user_id", flat=True)
        )
    now = timezone.now()
    to_create = [
        NotificationItem(
            user=u,
            title=title,
            body=body,
            notif_type="new_course_suggested",
            target_url=f"/courses/{course.id}",
            metadata_json={"courseId": str(course.id), "courseTitle": course.title},
            is_read=False,
            created_at=now,
        )
        for u in recipients
        if u.id not in existing_user_ids
    ]
    if to_create:
        NotificationItem.objects.bulk_create(to_create, batch_size=500)
    return len(to_create)


def does_user_match_course_audience(user: User, course: Course) -> bool:
    """Return True if user's sector, dept, job title, metro line, or leadership title matches course audience."""
    if getattr(user, "registration_type", "internal_employee") == "external_training":
        return False

    from apps.courses.models import CourseAudienceLeadership, CourseAudienceSector

    sector_ids = set(CourseAudienceSector.objects.filter(course=course).values_list("sector_id", flat=True))
    dept_ids = set(CourseAudienceDepartment.objects.filter(course=course).values_list("department_id", flat=True))
    job_ids = set(CourseAudienceJobTitle.objects.filter(course=course).values_list("job_title_id", flat=True))
    line_ids = set(CourseAudienceMetroLine.objects.filter(course=course).values_list("metro_line_id", flat=True))
    leadership_titles = set(
        CourseAudienceLeadership.objects.filter(course=course).values_list("leadership_title", flat=True)
    )

    user_dept_links = list(
        UserOrganizationalDepartment.objects.filter(user=user)
        .select_related("department")
        .values_list("department_id", "department__sector_id")
    )
    user_depts = {did for did, _ in user_dept_links if did is not None}
    user_sectors = {sid for _, sid in user_dept_links if sid is not None}
    user_jobs = set(user.user_job_titles.values_list("job_title_id", flat=True))
    user_leadership = (getattr(user, "leadership_title", None) or "").strip()

    if not sector_ids and not dept_ids and not job_ids and not line_ids and not leadership_titles:
        has_user_org_profile = bool(user.metro_line_id or user_depts or user_jobs)
        return not has_user_org_profile

    # AND across every configured targeting dimension (OR within multiple values of the same dimension)
    if leadership_titles and (not user_leadership or user_leadership not in leadership_titles):
        return False
    if line_ids and user.metro_line_id not in line_ids:
        return False
    if sector_ids and not (user_sectors & sector_ids):
        return False
    if dept_ids and not (user_depts & dept_ids):
        return False
    if job_ids and not (user_jobs & job_ids):
        return False
    return True


def is_course_visible_to_trainee(user: User, course: Course) -> bool:
    """Visibility across access_mode (all_trainees / targeted / hidden), enrollments & groups."""
    if course.lifecycle_status != "Published":
        return False
    from apps.groups.models import GroupCourseAssignment
    from apps.learning.models import Enrollment

    if Enrollment.objects.filter(user=user, course=course, source_grants__isnull=False).exists():
        return True
    if GroupCourseAssignment.objects.filter(
        course=course,
        group_renewal_cycle__training_group__is_archived=False,
        group_renewal_cycle__cycle_status="Active",
        group_renewal_cycle__training_group__memberships__user=user,
    ).exists():
        return True

    access_mode = getattr(course, "access_mode", "targeted") or "targeted"
    if access_mode == "hidden":
        return False
    if access_mode == "all_trainees":
        return True

    return does_user_match_course_audience(user, course)


def add_course_comment(*, author: User, course: Course, body: str) -> CourseComment:
    """Create a CourseComment preserving whitespace (OR-DB-04 Condition A)."""
    validate_non_empty_text(body)
    return CourseComment.objects.create(
        course=course,
        author_user=author,
        is_author_deleted=False,
        body=normalize_nfc_preserve_whitespace(body),
        created_at=timezone.now(),
    )


COMMENT_REPORT_REASONS_AR: dict[str, str] = {
    "inappropriate_content": "محتوى غير لائق",
    "misinformation": "معلومات خاطئة",
    "harassment": "إزعاج أو تحرش",
    "spam": "رسائل مزعجة",
    "other": "أخرى",
}

_REPORT_NOTES_SEPARATOR = " :: "


def format_stored_report_reason(reason: str, notes: str = "") -> str:
    """Encode report reason code/label and optional details cleanly within 500 chars."""
    clean_reason = normalize_nfc_preserve_whitespace(reason).strip()
    clean_notes = normalize_nfc_preserve_whitespace(notes).strip()
    if not clean_notes or clean_notes == clean_reason:
        return clean_reason[:500]
    combined = f"{clean_reason}{_REPORT_NOTES_SEPARATOR}{clean_notes}"
    return combined[:500]


def parse_stored_report_reason(stored: str) -> tuple[str, str, str | None]:
    """Decode stored CourseCommentReport.reason into (code, arabic_label, notes)."""
    raw = str(stored or "").strip()
    if _REPORT_NOTES_SEPARATOR in raw:
        code_part, notes_part = raw.split(_REPORT_NOTES_SEPARATOR, 1)
        code = code_part.strip()
        notes = notes_part.strip() or None
    else:
        code = raw
        notes = None
    label_ar = COMMENT_REPORT_REASONS_AR.get(code, code or "محتوى غير لائق")
    return code, label_ar, notes


def report_course_comment(
    *,
    reporter: User,
    comment: CourseComment,
    reason: str,
    notes: str = "",
) -> CourseCommentReport:
    """Create a CourseCommentReport while blocking self-reports and duplicates."""
    if comment.author_user_id is not None and comment.author_user_id == reporter.id:
        raise CourseDomainError(
            "SELF_REPORT_PROHIBITED",
            "لا يمكنك الإبلاغ عن تعليقك الخاص.",
            status_code=400,
        )
    validate_non_empty_text(reason)
    clean_reason = str(reason).strip()
    clean_notes = str(notes or "").strip()
    if clean_reason == "other" and not clean_notes:
        raise CourseDomainError(
            "VALIDATION_ERROR",
            "يرجى توضيح سبب الإبلاغ في حقل الملاحظات.",
            status_code=400,
        )
    if CourseCommentReport.objects.filter(
        comment=comment,
        reporter_user=reporter,
        status="Pending",
    ).exists():
        raise CourseDomainError(
            "ALREADY_REPORTED",
            "لقد قمت بالإبلاغ عن هذا التعليق مسبقاً وهو قيد المراجعة.",
            status_code=409,
        )
    return CourseCommentReport.objects.create(
        comment=comment,
        reporter_user=reporter,
        reason=format_stored_report_reason(clean_reason, clean_notes),
        status="Pending",
        created_at=timezone.now(),
    )


def get_or_create_course_qr(course: Course) -> CourseQrCode:
    """Return or lazily initialize a CourseQrCode configuration for a course."""
    qr = CourseQrCode.objects.filter(course=course).first()
    if qr is not None:
        return qr
    return CourseQrCode.objects.create(
        course=course,
        token=secrets.token_urlsafe(18),
        is_enabled=True,
        qr_mode="view_only",
        expires_at=None,
        updated_at=timezone.now(),
    )


def rotate_course_qr(course: Course) -> CourseQrCode:
    """Generate a new QR token for the course, invalidating prior links."""
    qr = get_or_create_course_qr(course)
    qr.token = secrets.token_urlsafe(18)
    qr.updated_at = timezone.now()
    qr.save(update_fields=["token", "updated_at"])
    return qr


def update_course_qr_settings(
    course: Course,
    *,
    is_enabled: bool | None = None,
    qr_mode: str | None = None,
    expires_at: Any = ...,
) -> CourseQrCode:
    """Update CourseQrCode settings."""
    qr = get_or_create_course_qr(course)
    update_fields = ["updated_at"]
    if is_enabled is not None:
        qr.is_enabled = bool(is_enabled)
        update_fields.append("is_enabled")
    if qr_mode is not None:
        if qr_mode not in {"view_only", "auto_enroll"}:
            raise CourseDomainError("VALIDATION_ERROR", "نمط رمز QR غير صالح.", 400)
        qr.qr_mode = qr_mode
        update_fields.append("qr_mode")
    if expires_at is not ...:
        qr.expires_at = expires_at
        update_fields.append("expires_at")
    qr.updated_at = timezone.now()
    qr.save(update_fields=update_fields)
    return qr



def anonymize_user_comments(user: User) -> int:
    """D-02: Anonymize CourseComment author on D-01 deletion ('مستخدم محذوف')."""
    return CourseComment.objects.filter(author_user=user).update(
        author_user=None,
        is_author_deleted=True,
    )

