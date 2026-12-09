"""Serializers for apps.groups."""
from __future__ import annotations

from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import serializers


def _is_iso_deadline_expired(raw_iso: str | None) -> bool | None:
    if not raw_iso:
        return None
    dt = parse_datetime(str(raw_iso))
    if dt is None:
        return None
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt, timezone.get_current_timezone())
    return dt <= timezone.now()

from apps.groups.models import (
    GroupAssistantAssignment,
    GroupCourseAssignment,
    GroupJoinRequest,
    GroupMembership,
    GroupRenewalCycle,
    GroupResource,
    TrainingGroup,
)


class GroupRenewalCycleSerializer(serializers.ModelSerializer):
    trainingGroupId = serializers.IntegerField(source="training_group_id", read_only=True)
    cycleCode = serializers.CharField(source="cycle_code", read_only=True)
    title = serializers.CharField(source="cycle_code", read_only=True)
    cycleNumber = serializers.IntegerField(source="cycle_number", read_only=True)
    startDateTime = serializers.DateTimeField(source="start_datetime", read_only=True)
    deadlineDateTime = serializers.DateTimeField(source="deadline_datetime", read_only=True)
    cycleStatus = serializers.CharField(source="cycle_status", read_only=True)
    status = serializers.SerializerMethodField()
    courses = serializers.SerializerMethodField()

    class Meta:
        model = GroupRenewalCycle
        fields = [
            "id",
            "trainingGroupId",
            "cycleCode",
            "title",
            "cycleNumber",
            "startDateTime",
            "deadlineDateTime",
            "cycleStatus",
            "status",
            "courses",
        ]

    def get_status(self, obj: GroupRenewalCycle) -> str:
        raw = (obj.cycle_status or "Active").lower()
        return "active" if raw in {"active", "scheduled"} else raw

    def get_courses(self, obj: GroupRenewalCycle) -> list[dict]:
        assignments = obj.course_assignments.select_related("course").order_by("id")
        return [
            {
                "id": str(a.course_id),
                "courseId": str(a.course_id),
                "title": a.course.title,
                "courseType": a.course.course_type,
                "courseRole": (
                    "reminder"
                    if (getattr(a, "course_role", "core") == "reminder" or a.course.course_type == "reminder")
                    else "core"
                ),
                "order": idx + 1,
                "customStartDateTime": a.custom_start_datetime.isoformat() if a.custom_start_datetime else None,
                "customDeadlineDateTime": a.custom_deadline_datetime.isoformat() if a.custom_deadline_datetime else None,
                "customPostDeadlinePolicy": a.custom_post_deadline_policy or None,
            }
            for idx, a in enumerate(assignments)
        ]


class TrainingGroupSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    groupType = serializers.CharField(source="group_type", read_only=True)
    isArchived = serializers.BooleanField(source="is_archived", read_only=True)
    autoRenewalEnabled = serializers.BooleanField(source="auto_renewal_enabled", read_only=True)
    intervalDays = serializers.IntegerField(source="interval_days", read_only=True)
    startDateTime = serializers.SerializerMethodField()
    deadlineDateTime = serializers.DateTimeField(source="deadline_datetime", read_only=True)
    nextScheduledRenewalDate = serializers.DateTimeField(source="next_scheduled_renewal_date", read_only=True)
    operationalStatus = serializers.SerializerMethodField()
    adminStatus = serializers.SerializerMethodField()
    enrollmentPolicy = serializers.SerializerMethodField()
    isEnrollmentOpen = serializers.SerializerMethodField()
    maxTrainees = serializers.SerializerMethodField()
    postDeadlinePolicy = serializers.SerializerMethodField()
    description = serializers.SerializerMethodField()
    traineeCount = serializers.SerializerMethodField()
    courseCount = serializers.SerializerMethodField()
    totalTraineesCount = serializers.SerializerMethodField()
    attentionTraineesCount = serializers.SerializerMethodField()
    totalCoursesCount = serializers.SerializerMethodField()
    averageProgressPercent = serializers.SerializerMethodField()
    timeStatus = serializers.SerializerMethodField()
    timeRemainingText = serializers.SerializerMethodField()
    renewalSchedule = serializers.SerializerMethodField()
    primaryInstructorId = serializers.SerializerMethodField()
    assistantLecturerIds = serializers.SerializerMethodField()
    supervisorIds = serializers.SerializerMethodField()
    traineeIds = serializers.SerializerMethodField()
    currentCycle = serializers.SerializerMethodField()
    courses = serializers.SerializerMethodField()
    instructors = serializers.SerializerMethodField()
    resources = serializers.SerializerMethodField()
    metrics = serializers.SerializerMethodField()
    summary = serializers.SerializerMethodField()

    class Meta:
        model = TrainingGroup
        fields = [
            "id",
            "name",
            "description",
            "groupType",
            "isArchived",
            "autoRenewalEnabled",
            "intervalDays",
            "startDateTime",
            "deadlineDateTime",
            "nextScheduledRenewalDate",
            "operationalStatus",
            "adminStatus",
            "enrollmentPolicy",
            "isEnrollmentOpen",
            "maxTrainees",
            "postDeadlinePolicy",
            "traineeCount",
            "courseCount",
            "totalTraineesCount",
            "attentionTraineesCount",
            "totalCoursesCount",
            "averageProgressPercent",
            "timeStatus",
            "timeRemainingText",
            "renewalSchedule",
            "primaryInstructorId",
            "assistantLecturerIds",
            "supervisorIds",
            "traineeIds",
            "currentCycle",
            "courses",
            "instructors",
            "resources",
            "metrics",
            "summary",
        ]

    def get_startDateTime(self, obj: TrainingGroup) -> str | None:
        cycle = self._get_active_cycle(obj)
        if cycle is not None and cycle.start_datetime is not None:
            return cycle.start_datetime.isoformat()
        if getattr(obj, "start_datetime", None) is not None:
            return obj.start_datetime.isoformat()
        return None

    def get_operationalStatus(self, obj: TrainingGroup) -> str:
        if obj.is_archived:
            return "expired"
        if obj.deadline_datetime and obj.deadline_datetime <= timezone.now():
            return "expired"
        return "active"

    def get_adminStatus(self, obj: TrainingGroup) -> str:
        return "archived" if obj.is_archived else "active"

    def get_enrollmentPolicy(self, obj: TrainingGroup) -> str:
        return getattr(obj, "enrollment_policy", None) or "approval_required"

    def get_isEnrollmentOpen(self, obj: TrainingGroup) -> bool:
        qr = getattr(obj, "qr_code", None)
        return bool(qr.is_enabled) if qr is not None else True

    def get_maxTrainees(self, obj: TrainingGroup):
        return getattr(obj, "max_trainees", None)

    def get_postDeadlinePolicy(self, obj: TrainingGroup) -> str:
        return getattr(obj, "post_deadline_policy", None) or "keep_no_cert"

    def _get_memberships(self, obj: TrainingGroup) -> list:
        if not hasattr(obj, "_ser_memberships"):
            obj._ser_memberships = list(
                GroupMembership.objects.filter(training_group=obj).select_related("user").order_by("id")
            )
        return obj._ser_memberships

    def _get_assistants(self, obj: TrainingGroup) -> list:
        if not hasattr(obj, "_ser_assistants"):
            obj._ser_assistants = list(obj.assistant_assignments.select_related("user").order_by("id"))
        return obj._ser_assistants

    def _get_active_cycle(self, obj: TrainingGroup):
        if not hasattr(obj, "_ser_active_cycle"):
            obj._ser_active_cycle = (
                GroupRenewalCycle.objects.filter(training_group=obj, cycle_status="Active")
                .order_by("-cycle_number")
                .first()
                or GroupRenewalCycle.objects.filter(training_group=obj).order_by("-cycle_number").first()
            )
        return obj._ser_active_cycle

    def get_description(self, obj: TrainingGroup) -> str:
        return obj.description or ""

    def get_traineeCount(self, obj: TrainingGroup) -> int:
        return len(self._get_memberships(obj))

    def get_courseCount(self, obj: TrainingGroup) -> int:
        return len(self.get_courses(obj))

    def get_totalTraineesCount(self, obj: TrainingGroup) -> int:
        return self.get_traineeCount(obj)

    def get_attentionTraineesCount(self, obj: TrainingGroup) -> int:
        metrics = self.get_metrics(obj)
        return int(metrics.get("cohortSummary", {}).get("totalAttentionCount", 0))

    def get_totalCoursesCount(self, obj: TrainingGroup) -> int:
        return self.get_courseCount(obj)

    def get_averageProgressPercent(self, obj: TrainingGroup) -> int:
        metrics = self.get_metrics(obj)
        return int(metrics.get("cohortSummary", {}).get("averageProgressPercent", 0) or 0)

    def get_timeStatus(self, obj: TrainingGroup) -> str:
        from django.utils import timezone

        now = timezone.now()
        if obj.is_archived or (obj.deadline_datetime and obj.deadline_datetime < now):
            return "expired"
        return "active"

    def get_timeRemainingText(self, obj: TrainingGroup) -> str:
        if obj.is_archived:
            return "مؤرشفة"
        if not obj.deadline_datetime:
            return "مستمرة"
        from django.utils import timezone

        now = timezone.now()
        if obj.deadline_datetime < now:
            return "منتهية الصلاحية"
        days = max(0, (obj.deadline_datetime - now).days)
        return f"متبقي {days} يوم" if days > 0 else "تنتهي اليوم"

    def get_renewalSchedule(self, obj: TrainingGroup) -> dict:
        from datetime import timedelta

        next_renewal = obj.next_scheduled_renewal_date
        if (
            next_renewal is None
            and obj.auto_renewal_enabled
            and obj.deadline_datetime is not None
            and obj.interval_days
        ):
            next_renewal = obj.deadline_datetime + timedelta(days=obj.interval_days)
        return {
            "autoRenewalEnabled": obj.auto_renewal_enabled,
            "intervalDays": obj.interval_days,
            "renewalIntervalDays": obj.interval_days,
            "nextScheduledRenewalDate": next_renewal,
            "recurrenceType": "custom" if obj.auto_renewal_enabled else "none",
        }

    def get_primaryInstructorId(self, obj: TrainingGroup) -> str:
        for row in self._get_assistants(obj):
            if row.assignment_role == "primary":
                return str(row.user_id)
        return ""

    def get_assistantLecturerIds(self, obj: TrainingGroup) -> list[str]:
        return [str(r.user_id) for r in self._get_assistants(obj) if r.assignment_role != "primary"]

    def get_supervisorIds(self, obj: TrainingGroup) -> list[str]:
        return [str(r.user_id) for r in self._get_assistants(obj)]

    def get_traineeIds(self, obj: TrainingGroup) -> list[str]:
        return [str(m.user_id) for m in self._get_memberships(obj)]

    def get_currentCycle(self, obj: TrainingGroup):
        cycle = self._get_active_cycle(obj)
        return GroupRenewalCycleSerializer(cycle).data if cycle is not None else None

    def get_courses(self, obj: TrainingGroup) -> list[dict]:
        if hasattr(obj, "_ser_courses"):
            return obj._ser_courses
        cycle = self._get_active_cycle(obj)
        if cycle is None:
            obj._ser_courses = []
            return []
        assignments = cycle.course_assignments.select_related("course").order_by("id")
        obj._ser_courses = [
            {
                "id": str(a.course_id),
                "courseId": str(a.course_id),
                "title": a.course.title,
                "courseType": a.course.course_type,
                "courseRole": (
                    "reminder"
                    if (getattr(a, "course_role", "core") == "reminder" or a.course.course_type == "reminder")
                    else "core"
                ),
                "customStartDateTime": a.custom_start_datetime.isoformat() if a.custom_start_datetime else None,
                "customDeadlineDateTime": a.custom_deadline_datetime.isoformat() if a.custom_deadline_datetime else None,
                "customPostDeadlinePolicy": a.custom_post_deadline_policy or None,
            }
            for a in assignments
        ]
        return obj._ser_courses

    def get_instructors(self, obj: TrainingGroup) -> list[dict]:
        import re as _re
        from apps.organization.models import UserJobTitle, UserOrganizationalDepartment

        rows = self._get_assistants(obj)
        user_ids = [r.user_id for r in rows]
        dept_map: dict[int, str] = {}
        job_map: dict[int, str] = {}
        if user_ids:
            for link in (
                UserOrganizationalDepartment.objects.filter(user_id__in=user_ids)
                .select_related("department")
                .order_by("id")
            ):
                if link.user_id not in dept_map and link.department is not None:
                    dept_map[link.user_id] = link.department.name_ar
            for jlink in (
                UserJobTitle.objects.filter(user_id__in=user_ids)
                .select_related("job_title", "department")
                .order_by("id")
            ):
                if jlink.user_id not in job_map and jlink.job_title is not None:
                    job_map[jlink.user_id] = jlink.job_title.name_ar
                if jlink.user_id not in dept_map and jlink.department is not None:
                    dept_map[jlink.user_id] = jlink.department.name_ar

        result: list[dict] = []
        for r in rows:
            is_dev = getattr(r.user, "role_id", None) == "developer"
            raw_phone = None if is_dev else getattr(r.user, "phone_e164", None)
            digits = _re.sub(r"\D+", "", raw_phone or "")
            if digits.startswith("0") and len(digits) == 11:
                digits = f"20{digits[1:]}"
            clean_phone = digits if len(digits) >= 8 else None
            is_primary = r.assignment_role == "primary"
            result.append(
                {
                    "userId": str(r.user_id),
                    "name": r.user.full_name,
                    "phone": raw_phone,
                    "cleanPhone": clean_phone,
                    "displayPhone": raw_phone,
                    "isPhoneValid": bool(clean_phone),
                    "instructorRole": "primary" if is_primary else "assistant",
                    "roleLabelAr": "المحاضر الأساسي" if is_primary else "المحاضر المساعد",
                    "jobTitle": job_map.get(r.user_id, ""),
                    "department": dept_map.get(r.user_id, ""),
                }
            )
        return result

    def get_resources(self, obj: TrainingGroup) -> list[dict]:
        return GroupResourceSerializer(obj.resources.all().order_by("id"), many=True).data

    def get_metrics(self, obj: TrainingGroup) -> dict:
        if hasattr(obj, "_ser_metrics"):
            return obj._ser_metrics

        courses = self.get_courses(obj)
        memberships = self._get_memberships(obj)
        course_ids = [int(c["courseId"]) for c in courses if str(c["courseId"]).isdigit()]
        member_ids = [m.user_id for m in memberships]

        # Bulk-fetch attempts, published lesson counts (main & refresher), and completed lessons (zero N+1)
        attempt_by_user_course: dict[tuple[int, int], tuple[int, int]] = {}
        lesson_count_by_pub: dict[int, int] = {}
        refresher_info_by_pub: dict[int, tuple[set[int], set[str], int]] = {}
        latest_pub_by_course: dict[int, int] = {}
        completed_ids_by_attempt: dict[int, set[int]] = {}
        refresher_done_by_attempt: dict[int, set[str]] = {}

        if course_ids:
            from apps.courses.models import LessonItem, Module, PublishedCourseVersion
            from apps.learning.models import CourseAttempt, LessonProgress

            pub_ids: set[int] = set()
            for pub_row in (
                PublishedCourseVersion.objects.filter(course_id__in=course_ids)
                .order_by("course_id", "-version_number")
                .values("id", "course_id", "refresher_config_json")
            ):
                if pub_row["course_id"] not in latest_pub_by_course:
                    latest_pub_by_course[pub_row["course_id"]] = pub_row["id"]
                    pub_ids.add(pub_row["id"])

            if member_ids:
                attempts = (
                    CourseAttempt.objects.filter(
                        enrollment__user_id__in=member_ids,
                        enrollment__course_id__in=course_ids,
                    )
                    .values(
                        "id",
                        "enrollment__user_id",
                        "enrollment__course_id",
                        "published_version_id",
                        "refresher_completed_item_ids_json",
                    )
                    .order_by("id")
                )
                for a in attempts:
                    key = (a["enrollment__user_id"], a["enrollment__course_id"])
                    attempt_by_user_course[key] = (a["id"], a["published_version_id"])
                    pub_ids.add(a["published_version_id"])
                    raw_ref_done = a.get("refresher_completed_item_ids_json")
                    if isinstance(raw_ref_done, list):
                        refresher_done_by_attempt[a["id"]] = {
                            str(x).strip() for x in raw_ref_done if str(x or "").strip()
                        }
                att_ids = [v[0] for v in attempt_by_user_course.values()]

                if att_ids:
                    for row in LessonProgress.objects.filter(
                        course_attempt_id__in=att_ids, is_completed=True
                    ).values("course_attempt_id", "lesson_item_id"):
                        completed_ids_by_attempt.setdefault(row["course_attempt_id"], set()).add(row["lesson_item_id"])

            if pub_ids:
                pub_cfg_by_id: dict[int, dict | None] = {
                    r["id"]: r["refresher_config_json"]
                    for r in PublishedCourseVersion.objects.filter(id__in=pub_ids).values("id", "refresher_config_json")
                }
                mods_by_pub: dict[int, list[int]] = {}
                for m_row in Module.objects.filter(published_version_id__in=pub_ids).values("id", "published_version_id"):
                    mods_by_pub.setdefault(m_row["published_version_id"], []).append(m_row["id"])
                lessons_by_pub: dict[int, list[tuple[int, int]]] = {}
                for l_row in LessonItem.objects.filter(module__published_version_id__in=pub_ids).values(
                    "id", "module_id", "module__published_version_id"
                ):
                    lessons_by_pub.setdefault(l_row["module__published_version_id"], []).append(
                        (l_row["id"], l_row["module_id"])
                    )
                for pid in pub_ids:
                    all_lessons = lessons_by_pub.get(pid, [])
                    lesson_count_by_pub[pid] = len(all_lessons)
                    cfg = pub_cfg_by_id.get(pid)
                    if isinstance(cfg, dict) and bool(cfg.get("enabled")):
                        ch_cfg = cfg.get("chapters") if isinstance(cfg.get("chapters"), dict) else {}
                        it_cfg = cfg.get("items") if isinstance(cfg.get("items"), dict) else {}
                        visible_pub_ids: set[int] = set()
                        visible_mod_ids: set[int] = set()
                        for mid in mods_by_pub.get(pid, []):
                            ch_entry = ch_cfg.get(str(mid))
                            if not (isinstance(ch_entry, dict) and ch_entry.get("isVisible") is False):
                                visible_mod_ids.add(mid)
                        for lid, mid in all_lessons:
                            if mid not in visible_mod_ids:
                                continue
                            it_entry = it_cfg.get(str(lid))
                            if not (isinstance(it_entry, dict) and it_entry.get("isVisible") is False):
                                visible_pub_ids.add(lid)
                        extra_item_ids: set[str] = set()
                        for ex_ch in cfg.get("extraChapters") or []:
                            if isinstance(ex_ch, dict):
                                for x in ex_ch.get("items") or []:
                                    if isinstance(x, dict) and x.get("id"):
                                        extra_item_ids.add(str(x["id"]).strip())
                        extra_by_ch = cfg.get("extraItemsByChapter")
                        if isinstance(extra_by_ch, dict):
                            for cid_str, ex_items in extra_by_ch.items():
                                ch_entry = ch_cfg.get(str(cid_str))
                                if isinstance(ch_entry, dict) and ch_entry.get("isVisible") is False:
                                    continue
                                if isinstance(ex_items, list):
                                    for x in ex_items:
                                        if isinstance(x, dict) and x.get("id"):
                                            extra_item_ids.add(str(x["id"]).strip())
                        refresher_info_by_pub[pid] = (
                            visible_pub_ids,
                            extra_item_ids,
                            len(visible_pub_ids) + len(extra_item_ids),
                        )

        trainee_metrics = []
        trainees_started = 0
        trainees_completed_all_core = 0
        total_completed_attempts = 0
        program_percent_sum = 0

        course_stats: dict[int, dict[str, int]] = {}
        for c in courses:
            cid = int(c["courseId"])
            is_rem = c.get("courseRole") == "reminder"
            l_pub = latest_pub_by_course.get(cid)
            default_tot = 0
            if l_pub is not None:
                if is_rem and l_pub in refresher_info_by_pub:
                    default_tot = refresher_info_by_pub[l_pub][2]
                else:
                    default_tot = lesson_count_by_pub.get(l_pub, 0)
            course_stats[cid] = {"started": 0, "completed": 0, "pct_sum": 0, "total_lessons": default_tot}
        core_course_ids = [int(c["courseId"]) for c in courses if c.get("courseRole") != "reminder" and str(c["courseId"]).isdigit()]

        from apps.organization.models import UserJobTitle, UserOrganizationalDepartment

        member_user_ids = [m.user_id for m in memberships]
        m_dept_map: dict[int, str] = {}
        m_sector_map: dict[int, str] = {}
        m_job_map: dict[int, str] = {}
        if member_user_ids:
            for dl in (
                UserOrganizationalDepartment.objects.filter(user_id__in=member_user_ids)
                .select_related("department", "department__sector")
                .order_by("id")
            ):
                if dl.user_id not in m_dept_map and dl.department is not None:
                    m_dept_map[dl.user_id] = dl.department.name_ar
                    if dl.department.sector is not None:
                        m_sector_map[dl.user_id] = dl.department.sector.name_ar
            for jl in (
                UserJobTitle.objects.filter(user_id__in=member_user_ids)
                .select_related("job_title", "department", "department__sector")
                .order_by("id")
            ):
                if jl.user_id not in m_job_map and jl.job_title is not None:
                    m_job_map[jl.user_id] = jl.job_title.name_ar
                if jl.user_id not in m_dept_map and jl.department is not None:
                    m_dept_map[jl.user_id] = jl.department.name_ar
                    if jl.department.sector is not None:
                        m_sector_map[jl.user_id] = jl.department.sector.name_ar

        for m in memberships:
            started_c = 0
            completed_c = 0
            completed_core_c = 0
            completed_lessons_total = 0
            required_lessons_total = 0
            pct_sum_user = 0
            progress_map: dict[str, dict] = {}

            for c in courses:
                cid = int(c["courseId"])
                is_rem = c.get("courseRole") == "reminder"
                att_info = attempt_by_user_course.get((m.user_id, cid))
                if att_info is not None:
                    att_id, pub_id = att_info
                    completed_set = completed_ids_by_attempt.get(att_id, set())
                    ref_done_set = refresher_done_by_attempt.get(att_id, set())
                    if is_rem and pub_id in refresher_info_by_pub:
                        visible_ids, extra_ids, tot_l = refresher_info_by_pub[pub_id]
                        done_l = (
                            min(tot_l, len(completed_set & visible_ids) + len(ref_done_set & extra_ids))
                            if tot_l > 0
                            else 0
                        )
                    else:
                        tot_l = lesson_count_by_pub.get(pub_id, 0)
                        done_l = min(tot_l, len(completed_set)) if tot_l > 0 else 0
                    if tot_l == 0:
                        pct = 0
                    elif done_l >= tot_l:
                        pct = 100
                    else:
                        pct = min(99, (done_l * 100 + tot_l // 2) // tot_l)
                else:
                    tot_l = course_stats[cid]["total_lessons"]
                    done_l = 0
                    pct = 0

                if tot_l > 0 and course_stats[cid]["total_lessons"] == 0:
                    course_stats[cid]["total_lessons"] = tot_l
                course_stats[cid]["pct_sum"] += pct

                if pct > 0:
                    started_c += 1
                    course_stats[cid]["started"] += 1
                if pct >= 100:
                    completed_c += 1
                    total_completed_attempts += 1
                    course_stats[cid]["completed"] += 1
                    if cid in core_course_ids:
                        completed_core_c += 1

                completed_lessons_total += done_l
                required_lessons_total += tot_l
                pct_sum_user += pct
                progress_map[str(cid)] = {
                    "progressPercent": pct,
                    "completedLessons": done_l,
                    "totalLessons": tot_l,
                    "isCompleted": pct >= 100,
                }

            prog_pct = round(pct_sum_user / len(courses)) if courses else 0
            program_percent_sum += prog_pct
            if started_c > 0:
                trainees_started += 1
            is_all_core_done = bool(core_course_ids) and completed_core_c >= len(core_course_ids)
            if is_all_core_done:
                trainees_completed_all_core += 1

            worst_attention = {"needsAttention": False, "level": "none", "reasonAr": ""}
            if not is_all_core_done and obj.deadline_datetime and not obj.is_archived:
                delta_sec = (obj.deadline_datetime - timezone.now()).total_seconds()
                if delta_sec <= 0:
                    worst_attention = {
                        "needsAttention": True,
                        "level": "danger",
                        "reasonAr": "انتهت المهلة الزمنية للمجموعة ولم يكتمل التدريب",
                    }
                elif delta_sec <= 7 * 86400:
                    days_rem = max(1, int(delta_sec // 86400))
                    worst_attention = {
                        "needsAttention": True,
                        "level": "warning",
                        "reasonAr": f"متبقي {days_rem} يوم على انتهاء المهلة",
                    }

            is_ext_member = getattr(m.user, "registration_type", "internal_employee") == "external_training"
            trainee_metrics.append(
                {
                    "userId": str(m.user_id),
                    "userName": m.user.full_name,
                    "email": m.user.email or m.user.phone_e164,
                    "phone": m.user.phone_e164 or "",
                    "registrationType": getattr(m.user, "registration_type", "internal_employee") or "internal_employee",
                    "isTemporary": bool(getattr(m.user, "is_temporary", False)) and not is_ext_member,
                    "sector": "متدرب خارجي" if is_ext_member else m_sector_map.get(m.user_id, ""),
                    "department": "" if is_ext_member else m_dept_map.get(m.user_id, ""),
                    "jobTitle": "متدرب خارجي" if is_ext_member else (m_job_map.get(m.user_id, "") or "متدرب"),
                    "enrolledAt": m.joined_at.isoformat() if m.joined_at else "",
                    "startedCoursesCount": started_c,
                    "completedCoursesCount": completed_c,
                    "totalRequiredCourses": len(courses),
                    "isAllCoreCompleted": is_all_core_done,
                    "programPercent": prog_pct,
                    "completedLessonsTotal": completed_lessons_total,
                    "totalRequiredLessons": required_lessons_total,
                    "courseProgressMap": progress_map,
                    "worstAttention": worst_attention,
                }
            )

        warning_alerts_count = sum(1 for tm in trainee_metrics if tm["worstAttention"]["level"] == "warning")
        danger_alerts_count = sum(1 for tm in trainee_metrics if tm["worstAttention"]["level"] == "danger")
        total_attention_count = warning_alerts_count + danger_alerts_count

        avg_group_pct = round(program_percent_sum / len(memberships)) if memberships else 0
        completion_rate = (
            round((trainees_completed_all_core * 100) / len(memberships))
            if memberships and core_course_ids
            else avg_group_pct
        )
        core_count = len(core_course_ids)
        rem_count = len(courses) - core_count
        is_deadline_passed = bool(obj.deadline_datetime and obj.deadline_datetime <= timezone.now())
        obj._ser_metrics = {
            "status": "expired" if (obj.is_archived or is_deadline_passed) else "active",
            "statusLabelAr": "منتهية الصلاحية" if (obj.is_archived or is_deadline_passed) else "نشطة — قيد التدريب",
            "timeRemainingText": self.get_timeRemainingText(obj),
            "totalTrainees": len(memberships),
            "activeCourses": len(courses),
            "completionRate": completion_rate,
            "cohortSummary": {
                "totalMembers": len(memberships),
                "totalCourses": len(courses),
                "coreCoursesCount": core_count,
                "reminderCoursesCount": rem_count,
                "traineesStarted": trainees_started,
                "traineesCompletedAllCore": trainees_completed_all_core,
                "completedAttempts": total_completed_attempts,
                "averageProgressPercent": avg_group_pct,
                "warningAlertsCount": warning_alerts_count,
                "dangerAlertsCount": danger_alerts_count,
                "totalAttentionCount": total_attention_count,
            },
            "traineeMetricsList": trainee_metrics,
            "assignedCoursesMetrics": [
                {
                    "courseId": c["courseId"],
                    "courseTitle": c["title"],
                    "courseRole": c.get("courseRole", "core"),
                    "order": idx + 1,
                    "totalRequiredLessons": course_stats.get(int(c["courseId"]), {}).get("total_lessons", 0),
                    "traineesStartedCount": course_stats.get(int(c["courseId"]), {}).get("started", 0),
                    "traineesCompletedCount": course_stats.get(int(c["courseId"]), {}).get("completed", 0),
                    "averageProgressPercent": (
                        round(course_stats.get(int(c["courseId"]), {}).get("pct_sum", 0) / len(memberships))
                        if memberships
                        else 0
                    ),
                    "completedCount": course_stats.get(int(c["courseId"]), {}).get("completed", 0),
                    "timeRemainingText": (
                        "منتهية الصلاحية"
                        if (
                            obj.is_archived
                            or (
                                _is_iso_deadline_expired(c.get("customDeadlineDateTime"))
                                if _is_iso_deadline_expired(c.get("customDeadlineDateTime")) is not None
                                else is_deadline_passed
                            )
                        )
                        else "متاحة"
                    ),
                    "effective": {
                        "hasStartOverride": bool(c.get("customStartDateTime")),
                        "hasDeadlineOverride": bool(c.get("customDeadlineDateTime")),
                        "isExpired": bool(
                            obj.is_archived
                            or (
                                _is_iso_deadline_expired(c.get("customDeadlineDateTime"))
                                if _is_iso_deadline_expired(c.get("customDeadlineDateTime")) is not None
                                else is_deadline_passed
                            )
                        ),
                        "effectivePostDeadlinePolicy": (
                            c.get("customPostDeadlinePolicy")
                            or getattr(obj, "post_deadline_policy", None)
                            or "keep_no_cert"
                        ),
                        "postDeadlinePolicy": (
                            c.get("customPostDeadlinePolicy")
                            or getattr(obj, "post_deadline_policy", None)
                            or "keep_no_cert"
                        ),
                        "startDateTime": c.get("customStartDateTime") or self.get_startDateTime(obj),
                        "deadlineDateTime": (
                            c.get("customDeadlineDateTime")
                            or (obj.deadline_datetime.isoformat() if obj.deadline_datetime else None)
                        ),
                    },
                }
                for idx, c in enumerate(courses)
            ],
        }
        return obj._ser_metrics

    def get_summary(self, obj: TrainingGroup) -> dict:
        return {
            "totalTrainees": self.get_traineeCount(obj),
            "activeCourses": self.get_courseCount(obj),
        }


class GroupAssistantSerializer(serializers.ModelSerializer):
    trainingGroupId = serializers.IntegerField(source="training_group_id", read_only=True)
    userId = serializers.IntegerField(source="user_id", read_only=True)
    assignmentRole = serializers.CharField(source="assignment_role", read_only=True)

    class Meta:
        model = GroupAssistantAssignment
        fields = ["id", "trainingGroupId", "userId", "assignmentRole"]


class GroupJoinRequestSerializer(serializers.ModelSerializer):
    trainingGroupId = serializers.IntegerField(source="training_group_id", read_only=True)
    userId = serializers.IntegerField(source="user_id", read_only=True)
    requestStatus = serializers.CharField(source="request_status", read_only=True)
    requestedAt = serializers.DateTimeField(source="requested_at", read_only=True)
    decidedAt = serializers.DateTimeField(source="decided_at", read_only=True)

    class Meta:
        model = GroupJoinRequest
        fields = ["id", "trainingGroupId", "userId", "requestStatus", "requestedAt", "decidedAt"]


class GroupResourceSerializer(serializers.ModelSerializer):
    trainingGroupId = serializers.IntegerField(source="training_group_id", read_only=True)
    meetingUrl = serializers.CharField(source="meeting_url", read_only=True)
    url = serializers.CharField(source="meeting_url", read_only=True)
    type = serializers.SerializerMethodField()

    class Meta:
        model = GroupResource
        fields = ["id", "trainingGroupId", "provider", "type", "title", "meetingUrl", "url"]

    def get_type(self, obj: GroupResource) -> str:
        return "link" if obj.provider == "other" else obj.provider

