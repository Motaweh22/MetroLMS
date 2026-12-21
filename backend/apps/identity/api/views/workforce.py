"""Admin Workforce Directory & Analytics endpoints (`GET /api/admin/workforce-directory`)."""
from __future__ import annotations

import datetime as dt
import io
import re

import openpyxl
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from django.db.models import Avg, Case, Count, Exists, FloatField, IntegerField, Max, Min, OuterRef, Q, Subquery, Value, When
from django.db.models.functions import Cast, Coalesce
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.views import APIView

from apps.identity.api.views.users import _gender_label_ar
from apps.identity.models import User
from apps.identity.models.entities import compute_age
from apps.learning.models import CertificateRecord, Enrollment
from apps.organization.models import (
    HistoricalServiceTrainingRecord,
    JobTitle,
    OrganizationalDepartment,
    UserJobTitle,
    UserOrganizationalDepartment,
)
from apps.organization.services.org_service import leadership_title_sort_key
from shared.api import error_response, success_response
from shared.db import chunked_in_queryset_list

ALLOWED_ROLES = {"developer", "super_admin", "admin", "assistant_admin"}

LEADERSHIP_RANK: dict[str, int] = {
    "العضو المنتدب": 1,
    "العضو المنتدب / رئيس مجلس الادارة": 1,
    "رئيس قطاع / مساعد رئيس الشركة": 2,
    "مدير عام تنفيذي": 3,
    "مدير عام": 4,
    "مدير إدارة / منسق ممتاز": 5,
    "رئيس قسم / منسق": 6,
    "مشرف / رئيس وردية": 7,
}

EXPORT_COLUMN_LABELS: dict[str, str] = {
    "employeeNumber": "الرقم الوظيفي",
    "name": "الاسم الكامل",
    "jobTitle": "المسمى الوظيفي",
    "leadershipTitle": "الصفة القيادية",
    "sector": "القطاع",
    "department": "الإدارة العامة",
    "metroLine": "الخط",
    "genderLabel": "النوع",
    "dateOfBirth": "تاريخ الميلاد",
    "age": "العمر",
    "appointmentDate": "تاريخ التعيين",
    "tenureYears": "سنوات الخدمة",
    "expectedRetirementDate": "التقاعد المتوقع",
    "educationalQualification": "المؤهل الدراسي",
    "coursesCount": "عدد الدورات",
    "coursesDetails": "الدورات وتواريخها",
    "phone": "الهاتف",
    "nationalId": "الرقم القومي",
    "email": "البريد الإلكتروني",
    "statusLabel": "الحالة",
    "isTemporaryLabel": "نوع التعاقد",
}


def _get_param_list(request: Request, key: str) -> list[str]:
    """Read repeated or comma-separated query param values, ignoring empty and 'all'."""
    out: list[str] = []
    for item in request.query_params.getlist(key):
        for part in str(item).split(","):
            val = part.strip()
            if val and val != "all" and val not in out:
                out.append(val)
    return out


def _get_highlighted_missing_fields(request: Request) -> set[str]:
    """Return essential field keys to highlight based on active missingData filters."""
    missing_vals = _get_param_list(request, "missingData")
    if not missing_vals or (len(missing_vals) == 1 and missing_vals[0] == "complete"):
        return set()
    all_essential = {
        "sector",
        "department",
        "metroLine",
        "jobTitle",
        "employeeNumber",
        "educationalQualification",
    }
    if "any" in missing_vals:
        return all_essential
    return {v for v in missing_vals if v in all_essential}


def _build_base_queryset(
    request: Request,
    *,
    skip_sector: bool = False,
    skip_department: bool = False,
    skip_missing: bool = False,
):
    qs = User.objects.select_related("metro_line").all()
    if request.user.role_id != "developer":
        qs = qs.exclude(role_id="developer")

    search = str(request.query_params.get("search") or "").strip()
    if search:
        qs = qs.filter(
            Q(full_name__icontains=search)
            | Q(employee_number__icontains=search)
            | Q(phone_e164__icontains=search)
            | Q(email__icontains=search)
        )

    sector_vals = [] if skip_sector else _get_param_list(request, "sectorId")
    if sector_vals:
        sector_q = Q()
        if "__external__" in sector_vals:
            sector_q |= Q(registration_type="external_training")
        if "__unassigned__" in sector_vals:
            sector_q |= Q(registration_type="internal_employee", user_departments__isnull=True)
        sector_ids = [int(x) for x in sector_vals if x.isdigit()]
        if sector_ids:
            sector_q |= Q(registration_type="internal_employee", user_departments__department__sector_id__in=sector_ids)
        if sector_q:
            qs = qs.filter(sector_q).distinct()

    dept_vals = [] if skip_department else _get_param_list(request, "departmentId")
    if dept_vals:
        dept_q = Q()
        if "__unassigned__" in dept_vals:
            dept_q |= Q(user_departments__isnull=True) | Q(user_departments__department__name_ar="غير محدد")
        dept_ids = [int(x) for x in dept_vals if x.isdigit()]
        if dept_ids:
            dept_q |= Q(user_departments__department_id__in=dept_ids)
        if dept_q:
            qs = qs.filter(dept_q).distinct()

    job_ids = [int(x) for x in _get_param_list(request, "jobTitleId") if x.isdigit()]
    if job_ids:
        qs = qs.filter(user_job_titles__job_title_id__in=job_ids).distinct()

    lead_vals = _get_param_list(request, "leadershipTitle")
    if lead_vals:
        lead_q = Q()
        if "__any__" in lead_vals:
            lead_q |= Q(leadership_title__isnull=False) & ~Q(leadership_title="")
        if "__none__" in lead_vals:
            lead_q |= Q(leadership_title__isnull=True) | Q(leadership_title="")
        exact_leads = [x for x in lead_vals if x not in {"__any__", "__none__"}]
        if exact_leads:
            lead_q |= Q(leadership_title__in=exact_leads)
        if lead_q:
            qs = qs.filter(lead_q)

    line_ids = [int(x) for x in _get_param_list(request, "metroLineId") if x.isdigit()]
    if line_ids:
        qs = qs.filter(metro_line_id__in=line_ids)

    status_vals = _get_param_list(request, "statusFilter")
    if status_vals:
        statuses = [("Active" if v == "active" else "Suspended") for v in status_vals if v in {"active", "suspended"}]
        contracts = [(v == "temporary") for v in status_vals if v in {"temporary", "permanent"}]
        if statuses:
            qs = qs.filter(status__in=statuses)
        if len(set(contracts)) == 1:
            if contracts[0]:
                qs = qs.filter(is_temporary=True, registration_type="internal_employee")
            else:
                qs = qs.filter(is_temporary=False)

    genders = [g.lower() for g in _get_param_list(request, "gender") if g.lower() in {"male", "female"}]
    if genders:
        qs = qs.filter(gender__in=genders)

    retire_year = str(request.query_params.get("retireYear") or "all").strip()
    if retire_year == "__missing__":
        qs = qs.filter(expected_retirement_date__isnull=True)
    elif retire_year.isdigit() and len(retire_year) == 4:
        qs = qs.filter(expected_retirement_date__year=int(retire_year))

    retire_from_year = str(request.query_params.get("retireFromYear") or "").strip()
    if retire_from_year.isdigit() and len(retire_from_year) == 4:
        qs = qs.filter(expected_retirement_date__year__gte=int(retire_from_year))

    retire_to_year = str(request.query_params.get("retireToYear") or "").strip()
    if retire_to_year.isdigit() and len(retire_to_year) == 4:
        qs = qs.filter(expected_retirement_date__year__lte=int(retire_to_year))

    has_enr = Enrollment.objects.filter(user_id=OuterRef("pk"), source_grants__isnull=False)
    has_hist = HistoricalServiceTrainingRecord.objects.filter(user_id=OuterRef("pk"))
    has_failed_hist = HistoricalServiceTrainingRecord.objects.filter(user_id=OuterRef("pk"), course_name__icontains="راسب")
    has_passed_hist = HistoricalServiceTrainingRecord.objects.filter(user_id=OuterRef("pk")).exclude(course_name__icontains="راسب")
    has_cert = CertificateRecord.objects.filter(course_attempt__enrollment__user_id=OuterRef("pk"), revoked_at__isnull=True)
    training_filter = str(request.query_params.get("trainingFilter") or "all").strip()
    if training_filter == "has":
        qs = qs.filter(Q(Exists(has_enr)) | Q(Exists(has_hist)))
    elif training_filter == "none":
        qs = qs.filter(~Exists(has_enr) & ~Exists(has_hist))
    elif training_filter == "failed":
        qs = qs.filter(Exists(has_failed_hist))
    elif training_filter == "passed":
        qs = qs.filter(Q(Exists(has_passed_hist)) | Q(Exists(has_cert)))

    if not skip_missing:
        missing_vals = _get_param_list(request, "missingData")
        if missing_vals:
            q_sector = Q(registration_type="internal_employee", user_departments__isnull=True)
            q_dept = Q(registration_type="internal_employee") & (
                Q(user_departments__isnull=True) | Q(user_departments__department__name_ar="غير محدد")
            )
            q_line = Q(registration_type="internal_employee", metro_line__isnull=True)
            q_job = Q(registration_type="internal_employee", user_job_titles__isnull=True)
            q_emp = Q(employee_number__isnull=True) | Q(employee_number="")
            q_edu = (
                Q(educational_qualification__isnull=True)
                | Q(educational_qualification="")
                | Q(educational_qualification="غير محدد")
            )
            q_any = q_sector | q_dept | q_line | q_job | q_emp | q_edu

            if "complete" in missing_vals and len(missing_vals) == 1:
                qs = qs.exclude(q_any).distinct()
            else:
                comb = Q()
                if "any" in missing_vals:
                    comb |= q_any
                if "sector" in missing_vals:
                    comb |= q_sector
                if "department" in missing_vals:
                    comb |= q_dept
                if "metroLine" in missing_vals:
                    comb |= q_line
                if "jobTitle" in missing_vals:
                    comb |= q_job
                if "employeeNumber" in missing_vals:
                    comb |= q_emp
                if "educationalQualification" in missing_vals:
                    comb |= q_edu
                if comb:
                    qs = qs.filter(comb).distinct()

    return qs


def _apply_kpi_and_sort(
    qs,
    request: Request,
    current_year: int,
    hire_year: int | None = None,
    retire_year: int | None = None,
):
    kpi = str(request.query_params.get("kpi") or "all").strip()
    if kpi == "hiredThisYear":
        if hire_year is None:
            raw_hy = str(request.query_params.get("hireYear") or "").strip()
            hire_year = int(raw_hy) if raw_hy.isdigit() and len(raw_hy) == 4 else current_year
        qs = qs.filter(appointment_date__year=hire_year)
    elif kpi == "retiringThisYear":
        if retire_year is None:
            raw_ry = str(request.query_params.get("kpiRetireYear") or "").strip()
            retire_year = int(raw_ry) if raw_ry.isdigit() and len(raw_ry) == 4 else current_year
        qs = qs.filter(expected_retirement_date__year=retire_year)

    sort_by = str(request.query_params.get("sortBy") or "id").strip()
    sort_dir = str(request.query_params.get("sortDir") or "asc").strip().lower()
    if sort_by == "leadershipTitle":
        rank_expr = Case(
            When(Q(leadership_title__contains="العضو المنتدب") | Q(leadership_title__contains="رئيس مجلس"), then=Value(1)),
            When(
                Q(leadership_title__contains="رئيس قطاع")
                | Q(leadership_title__contains="مساعد رئيس الشركة")
                | Q(leadership_title__contains="إدارة مركزية"),
                then=Value(2),
            ),
            When(leadership_title__contains="مدير عام تنفيذي", then=Value(3)),
            When(leadership_title__contains="مدير عام", then=Value(4)),
            When(
                Q(leadership_title__contains="مدير إدارة")
                | Q(leadership_title__contains="مدير ادارة")
                | Q(leadership_title__contains="منسق ممتاز"),
                then=Value(5),
            ),
            When(
                Q(leadership_title__contains="رئيس قسم") | Q(leadership_title__contains="رئيس وحدة"),
                then=Value(6),
            ),
            When(
                Q(leadership_title__contains="مشرف") | Q(leadership_title__contains="رئيس وردية"),
                then=Value(7),
            ),
            When(
                Q(leadership_title__contains="قائد فريق") | Q(leadership_title__contains="منسق"),
                then=Value(8),
            ),
            default=Value(999),
            output_field=IntegerField(),
        )
        qs = qs.annotate(_lead_rank=rank_expr)
        if sort_dir == "desc":
            return qs.order_by("_lead_rank", "id")
        has_lead = Case(
            When(Q(leadership_title__isnull=False) & ~Q(leadership_title=""), then=Value(0)),
            default=Value(1),
            output_field=IntegerField(),
        )
        return qs.annotate(_has_lead=has_lead).order_by("_has_lead", "-_lead_rank", "id")

    if sort_by == "coursesCount":
        enr_sq = Subquery(
            Enrollment.objects.filter(user_id=OuterRef("pk"), source_grants__isnull=False)
            .values("user_id")
            .annotate(c=Count("id", distinct=True))
            .values("c")[:1],
            output_field=IntegerField(),
        )
        hist_sq = Subquery(
            HistoricalServiceTrainingRecord.objects.filter(user_id=OuterRef("pk"))
            .values("user_id")
            .annotate(c=Count("id"))
            .values("c")[:1],
            output_field=IntegerField(),
        )
        prefix = "-" if sort_dir == "desc" else ""
        return qs.annotate(
            _courses_count=Coalesce(enr_sq, Value(0)) + Coalesce(hist_sq, Value(0))
        ).order_by(f"{prefix}_courses_count", "id")

    sort_field_map = {
        "id": "id",
        "employeeNumber": "employee_number",
        "name": "full_name",
        "appointmentDate": "appointment_date",
        "expectedRetirementDate": "expected_retirement_date",
        "dateOfBirth": "date_of_birth",
        "age": "age",
        "status": "status",
    }
    field = sort_field_map.get(sort_by, "id")
    prefix = "-" if sort_dir == "desc" else ""
    return qs.order_by(f"{prefix}{field}", "id")


def _hydrate_rows(user_list: list[User], highlight_fields: set[str] | None = None) -> list[dict[str, object]]:
    user_ids = [u.id for u in user_list]
    dept_obj_map: dict[int, OrganizationalDepartment] = {}
    for link in chunked_in_queryset_list(
        UserOrganizationalDepartment.objects.select_related("department", "department__sector").order_by("id"),
        "user_id",
        user_ids,
    ):
        if link.user_id not in dept_obj_map and link.department is not None:
            dept_obj_map[link.user_id] = link.department

    job_obj_map: dict[int, JobTitle] = {}
    for jlink in chunked_in_queryset_list(
        UserJobTitle.objects.select_related("job_title", "department", "department__sector").order_by("id"),
        "user_id",
        user_ids,
    ):
        if jlink.user_id not in job_obj_map and jlink.job_title is not None:
            job_obj_map[jlink.user_id] = jlink.job_title
        if jlink.user_id not in dept_obj_map and jlink.department is not None:
            dept_obj_map[jlink.user_id] = jlink.department

    enr_counts: dict[int, int] = {}
    courses_details_map: dict[int, list[dict[str, str]]] = {}
    cert_enr_ids = set(
        CertificateRecord.objects.filter(
            course_attempt__enrollment__user_id__in=user_ids,
            revoked_at__isnull=True,
        ).values_list("course_attempt__enrollment_id", flat=True)
    ) if user_ids else set()
    for enr in chunked_in_queryset_list(
        Enrollment.objects.filter(source_grants__isnull=False)
        .select_related("course")
        .prefetch_related("source_grants__training_group")
        .distinct(),
        "user_id",
        user_ids,
    ):
        enr_counts[enr.user_id] = enr_counts.get(enr.user_id, 0) + 1
        start_str = enr.enrolled_at.date().isoformat() if getattr(enr, "enrolled_at", None) else ""
        end_dates = [
            g.training_group.deadline_datetime.date().isoformat()
            for g in enr.source_grants.all()
            if getattr(g, "training_group", None) and getattr(g.training_group, "deadline_datetime", None)
        ]
        end_str = max(end_dates) if end_dates else ""
        is_passed = enr.id in cert_enr_ids
        courses_details_map.setdefault(enr.user_id, []).append(
            {
                "title": enr.course.title if enr.course else "",
                "startDate": start_str,
                "endDate": end_str,
                "resultStatus": "passed" if is_passed else "in_progress",
                "resultLabel": "ناجح" if is_passed else "قيد الدراسة",
            }
        )

    hist_counts: dict[int, int] = {}
    _until_re = re.compile(r"\(?\s*حتى\s*(\d{4}-\d{2}-\d{2})\s*\)?")
    _fail_re = re.compile(r"\(\s*راسب[^)]*\)")
    for hist in chunked_in_queryset_list(
        HistoricalServiceTrainingRecord.objects.all(),
        "user_id",
        user_ids,
    ):
        if hist.user_id is not None:
            hist_counts[hist.user_id] = hist_counts.get(hist.user_id, 0) + 1
            raw_title = (hist.course_name or "").strip()
            m_until = _until_re.search(raw_title)
            end_str = m_until.group(1) if m_until else ""
            if not end_str and getattr(hist, "certificate_info_or_notes", None):
                m_cert = _until_re.search(str(hist.certificate_info_or_notes))
                if m_cert:
                    end_str = m_cert.group(1)
            clean_title = _until_re.sub("", raw_title).strip() if m_until else raw_title
            is_failed = "راسب" in clean_title or "راسب" in str(getattr(hist, "certificate_info_or_notes", "") or "")
            if is_failed:
                result_status = "failed"
                result_label = "راسب (ويعمل مشرف)" if "ويعمل مشرف" in clean_title else "راسب"
                clean_title = _fail_re.sub("", clean_title).strip()
            else:
                result_status = "passed"
                result_label = "ناجح"
            start_str = hist.completion_date.isoformat() if hist.completion_date else ""
            courses_details_map.setdefault(hist.user_id, []).append(
                {
                    "title": clean_title,
                    "startDate": start_str,
                    "endDate": end_str,
                    "resultStatus": result_status,
                    "resultLabel": result_label,
                }
            )

    today = timezone.localdate()
    rows: list[dict[str, object]] = []
    for u in user_list:
        is_ext = getattr(u, "registration_type", "internal_employee") == "external_training"
        is_temp = bool(getattr(u, "is_temporary", False)) and not is_ext
        d_obj = None if is_ext else dept_obj_map.get(u.id)
        s_obj = d_obj.sector if d_obj and d_obj.sector else None
        j_obj = None if is_ext else job_obj_map.get(u.id)

        tenure_years: str = ""
        if u.appointment_date:
            days = max(0, (today - u.appointment_date).days)
            tenure_years = f"{days / 365.25:.1f}"

        is_active_user = (u.status or "Active") == "Active"
        courses_total = enr_counts.get(u.id, 0) + hist_counts.get(u.id, 0)
        dept_name = "" if is_ext else (d_obj.name_ar if d_obj else "")
        sec_name = "متدرب خارجي" if is_ext else (s_obj.name_ar if s_obj else "")
        job_name = "متدرب خارجي" if is_ext else (j_obj.name_ar if j_obj else "")
        line_name = "" if is_ext else (u.metro_line.name_ar if u.metro_line else "")
        edu_val = u.educational_qualification or ""
        hf = highlight_fields or set()
        has_missing_essential = False
        if hf and not is_ext:
            has_missing_essential = (
                ("employeeNumber" in hf and not (u.employee_number or "").strip())
                or ("sector" in hf and not sec_name)
                or ("department" in hf and (not dept_name or dept_name == "غير محدد"))
                or ("metroLine" in hf and not line_name)
                or ("jobTitle" in hf and not job_name)
                or ("educationalQualification" in hf and (not edu_val.strip() or edu_val.strip() == "غير محدد"))
            )

        rows.append(
            {
                "id": str(u.id),
                "employeeNumber": u.employee_number or "",
                "name": u.full_name,
                "registrationType": getattr(u, "registration_type", "internal_employee") or "internal_employee",
                "isTemporary": is_temp,
                "isTemporaryLabel": "مؤقت" if is_temp else "دائم",
                "hasMissingEssential": has_missing_essential,
                "jobTitle": job_name,
                "leadershipTitle": "" if is_ext else (u.leadership_title or ""),
                "sectorId": s_obj.id if s_obj else None,
                "sector": sec_name,
                "departmentId": d_obj.id if d_obj else None,
                "department": dept_name,
                "metroLine": line_name,
                "gender": u.gender or "male",
                "genderLabel": _gender_label_ar(u.gender),
                "dateOfBirth": u.date_of_birth.isoformat() if u.date_of_birth else "",
                "age": compute_age(u.date_of_birth) if u.date_of_birth else (u.age if u.age is not None else ""),
                "appointmentDate": u.appointment_date.isoformat() if u.appointment_date else "",
                "tenureYears": tenure_years,
                "expectedRetirementDate": u.expected_retirement_date.isoformat() if u.expected_retirement_date else "",
                "educationalQualification": u.educational_qualification or "",
                "coursesCount": courses_total,
                "coursesDetails": courses_details_map.get(u.id, []),
                "phone": u.phone_e164 or "",
                "nationalId": u.national_id or "",
                "email": u.email or "",
                "status": "active" if is_active_user else "suspended",
                "statusLabel": "نشط" if is_active_user else "موقوف",
            }
        )
    return rows


class AdminWorkforceDirectoryView(APIView):
    """GET /api/admin/workforce-directory — Server-side paginated KPIs & workforce table."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request):
        if request.user.role_id not in ALLOWED_ROLES:
            return error_response(
                "PERMISSION_DENIED",
                "ليس لديك صلاحية عرض صفحة متابعة القوى العاملة.",
                status.HTTP_403_FORBIDDEN,
            )

        current_year = timezone.localdate().year
        hire_year_raw = str(request.query_params.get("hireYear") or "").strip()
        target_hire_year = (
            int(hire_year_raw)
            if hire_year_raw.isdigit() and len(hire_year_raw) == 4
            else current_year
        )
        retire_year_raw = str(request.query_params.get("kpiRetireYear") or "").strip()
        target_retire_year = (
            int(retire_year_raw)
            if retire_year_raw.isdigit() and len(retire_year_raw) == 4
            else current_year
        )
        age_year_raw = str(request.query_params.get("kpiAgeYear") or "").strip()
        target_age_year = (
            int(age_year_raw)
            if age_year_raw.isdigit() and len(age_year_raw) == 4
            else current_year
        )
        base_qs = _build_base_queryset(request)

        # Dynamic KPIs reflecting base filters
        total_cnt = base_qs.count()
        active_cnt = base_qs.filter(status="Active").count()
        suspended_cnt = max(0, total_cnt - active_cnt)
        temp_cnt = base_qs.filter(is_temporary=True, registration_type="internal_employee").count()
        hired_cnt = base_qs.filter(appointment_date__year=target_hire_year).count()
        retiring_cnt = base_qs.filter(expected_retirement_date__year=target_retire_year).count()
        missing_retire_cnt = base_qs.filter(expected_retirement_date__isnull=True).count()
        age_qs = base_qs.exclude(age__isnull=True)
        year_delta = target_age_year - current_year
        if year_delta > 0:
            age_qs = age_qs.filter(
                Q(expected_retirement_date__isnull=True)
                | Q(expected_retirement_date__year__gte=target_age_year)
            )
        elif year_delta < 0:
            age_qs = age_qs.filter(
                Q(appointment_date__isnull=True) | Q(appointment_date__year__lte=target_age_year),
                age__gte=max(0, 16 - year_delta),
            )
        age_stats = age_qs.aggregate(
            avg_age=Avg(Cast("age", FloatField())),
            min_age=Min("age"),
            max_age=Max("age"),
        )
        if age_stats["avg_age"] is not None:
            avg_age = round(float(age_stats["avg_age"]) + year_delta, 1)
            min_age = (age_stats["min_age"] + year_delta) if age_stats["min_age"] is not None else None
            max_age = (age_stats["max_age"] + year_delta) if age_stats["max_age"] is not None else None
        else:
            avg_age = None
            min_age = None
            max_age = None

        filtered_qs = _apply_kpi_and_sort(base_qs, request, current_year, target_hire_year, target_retire_year)
        filtered_total = filtered_qs.count()

        # Sector breakdown reflecting all active filters except sectorId
        no_sector_base = _build_base_queryset(request, skip_sector=True)
        no_sector_filtered = _apply_kpi_and_sort(
            no_sector_base, request, current_year, target_hire_year, target_retire_year
        ).order_by()
        sector_rows = list(
            no_sector_filtered.filter(registration_type="internal_employee")
            .values("user_departments__department__sector_id", "user_departments__department__sector__name_ar")
            .annotate(cnt=Count("id", distinct=True))
            .order_by("-cnt")
        )
        sector_breakdown: list[dict[str, object]] = []
        for sr in sector_rows:
            sid = sr["user_departments__department__sector_id"]
            cnt = int(sr["cnt"] or 0)
            if cnt <= 0:
                continue
            if sid is None:
                sector_breakdown.append({"key": "__unassigned__", "label": "بدون قطاع", "count": cnt})
            else:
                sector_breakdown.append(
                    {
                        "key": str(sid),
                        "label": sr["user_departments__department__sector__name_ar"] or str(sid),
                        "count": cnt,
                    }
                )
        ext_cnt = no_sector_filtered.filter(registration_type="external_training").count()
        if ext_cnt > 0:
            sector_breakdown.append({"key": "__external__", "label": "متدرب خارجي", "count": ext_cnt})

        # Department breakdown when one or more numeric sectors are selected
        selected_numeric_sectors = [int(x) for x in _get_param_list(request, "sectorId") if x.isdigit()]
        department_breakdown: list[dict[str, object]] = []
        if selected_numeric_sectors:
            no_dept_base = _build_base_queryset(request, skip_department=True)
            no_dept_filtered = _apply_kpi_and_sort(
                no_dept_base, request, current_year, target_hire_year, target_retire_year
            ).order_by()
            dept_rows = list(
                no_dept_filtered.filter(
                    registration_type="internal_employee",
                    user_departments__department__sector_id__in=selected_numeric_sectors,
                )
                .values("user_departments__department_id", "user_departments__department__name_ar")
                .annotate(cnt=Count("id", distinct=True))
                .order_by("-cnt")
            )
            for dr in dept_rows:
                did = dr["user_departments__department_id"]
                cnt = int(dr["cnt"] or 0)
                if did is not None and cnt > 0:
                    department_breakdown.append(
                        {
                            "key": str(did),
                            "label": dr["user_departments__department__name_ar"] or str(did),
                            "count": cnt,
                        }
                    )

        try:
            page = max(1, int(request.query_params.get("page") or 1))
        except (TypeError, ValueError):
            page = 1
        try:
            page_size = min(100, max(10, int(request.query_params.get("pageSize") or 25)))
        except (TypeError, ValueError):
            page_size = 25

        total_pages = max(1, (filtered_total + page_size - 1) // page_size)
        if page > total_pages:
            page = total_pages
        offset = (page - 1) * page_size

        page_users = list(filtered_qs[offset : offset + page_size])
        highlight_fields = _get_highlighted_missing_fields(request)
        rows = _hydrate_rows(page_users, highlight_fields=highlight_fields)

        retire_years = sorted(
            {
                d.year
                for d in User.objects.exclude(expected_retirement_date__isnull=True).values_list(
                    "expected_retirement_date", flat=True
                )
                if d is not None
            }
        )

        hire_years = sorted(
            {
                d.year
                for d in User.objects.exclude(appointment_date__isnull=True).values_list(
                    "appointment_date", flat=True
                )
                if d is not None
            }
            | {current_year},
            reverse=True,
        )

        leadership_titles = sorted(
            {
                t.strip()
                for t in User.objects.exclude(leadership_title__isnull=True).values_list("leadership_title", flat=True)
                if t and t.strip()
            },
            key=lambda t: leadership_title_sort_key(t),
        )

        # Missing essential data counts (reflecting active filters except missingData)
        no_miss_base = _build_base_queryset(request, skip_missing=True)
        no_miss_filtered = _apply_kpi_and_sort(
            no_miss_base, request, current_year, target_hire_year, target_retire_year
        ).order_by()
        q_sector = Q(registration_type="internal_employee", user_departments__isnull=True)
        q_dept = Q(registration_type="internal_employee") & (
            Q(user_departments__isnull=True) | Q(user_departments__department__name_ar="غير محدد")
        )
        q_line = Q(registration_type="internal_employee", metro_line__isnull=True)
        q_job = Q(registration_type="internal_employee", user_job_titles__isnull=True)
        q_emp = Q(employee_number__isnull=True) | Q(employee_number="")
        q_edu = (
            Q(educational_qualification__isnull=True)
            | Q(educational_qualification="")
            | Q(educational_qualification="غير محدد")
        )
        q_any = q_sector | q_dept | q_line | q_job | q_emp | q_edu
        no_miss_total = no_miss_filtered.count()
        any_missing_cnt = no_miss_filtered.filter(q_any).distinct().count()
        missing_counts = {
            "any": any_missing_cnt,
            "sector": no_miss_filtered.filter(q_sector).distinct().count(),
            "department": no_miss_filtered.filter(q_dept).distinct().count(),
            "metroLine": no_miss_filtered.filter(q_line).distinct().count(),
            "jobTitle": no_miss_filtered.filter(q_job).distinct().count(),
            "employeeNumber": no_miss_filtered.filter(q_emp).distinct().count(),
            "educationalQualification": no_miss_filtered.filter(q_edu).distinct().count(),
            "complete": max(0, no_miss_total - any_missing_cnt),
        }

        age_years = sorted({current_year} | set(retire_years))

        return success_response(
            {
                "currentYear": current_year,
                "selectedHireYear": target_hire_year,
                "selectedRetireYear": target_retire_year,
                "selectedAgeYear": target_age_year,
                "kpis": {
                    "total": total_cnt,
                    "activeCount": active_cnt,
                    "suspendedCount": suspended_cnt,
                    "temporaryCount": temp_cnt,
                    "hiredThisYearCount": hired_cnt,
                    "retiringThisYearCount": retiring_cnt,
                    "missingRetirementCount": missing_retire_cnt,
                    "averageAge": avg_age,
                    "minAge": min_age,
                    "maxAge": max_age,
                },
                "retireYears": retire_years,
                "hireYears": hire_years,
                "ageYears": age_years,
                "leadershipTitles": leadership_titles,
                "sectorBreakdown": sector_breakdown,
                "departmentBreakdown": department_breakdown,
                "missingCounts": missing_counts,
                "rows": rows,
                "pagination": {
                    "page": page,
                    "pageSize": page_size,
                    "totalCount": filtered_total,
                    "totalPages": total_pages,
                },
            }
        )


class AdminWorkforceExportView(APIView):
    """GET /api/admin/workforce-directory/export — Export filtered rows with chosen columns as styled RTL Excel (.xlsx)."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request):
        if request.user.role_id not in ALLOWED_ROLES:
            return error_response(
                "PERMISSION_DENIED",
                "ليس لديك صلاحية تصدير بيانات القوى العاملة.",
                status.HTTP_403_FORBIDDEN,
            )

        current_year = timezone.localdate().year
        base_qs = _build_base_queryset(request)
        filtered_qs = _apply_kpi_and_sort(base_qs, request, current_year)

        raw_cols = str(request.query_params.get("columns") or "").strip()
        req_cols = [c.strip() for c in raw_cols.split(",") if c.strip() in EXPORT_COLUMN_LABELS]
        if not req_cols:
            req_cols = ["employeeNumber", "name", "jobTitle", "sector", "department", "metroLine", "statusLabel"]

        users = list(filtered_qs[:10000])
        highlight_fields = _get_highlighted_missing_fields(request)
        rows = _hydrate_rows(users, highlight_fields=highlight_fields)

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "بيانات_العاملين"
        ws.views.sheetView[0].rightToLeft = True
        ws.freeze_panes = "A2"

        header_fill = PatternFill(start_color="1A3A5C", end_color="1A3A5C", fill_type="solid")
        header_font = Font(name="Arial", size=12, bold=True, color="FFFFFF")
        header_align = Alignment(horizontal="center", vertical="center", wrap_text=True)

        body_font = Font(name="Arial", size=11, color="000000")
        zebra_fill = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
        row_orange_fill = PatternFill(start_color="FCE4D6", end_color="FCE4D6", fill_type="solid")
        cell_orange_fill = PatternFill(start_color="F4B084", end_color="F4B084", fill_type="solid")
        essential_cols = {
            "employeeNumber",
            "name",
            "jobTitle",
            "sector",
            "department",
            "metroLine",
            "genderLabel",
            "dateOfBirth",
            "age",
            "appointmentDate",
            "tenureYears",
            "expectedRetirementDate",
            "educationalQualification",
            "phone",
            "nationalId",
            "email",
            "statusLabel",
            "isTemporaryLabel",
        }
        target_check_cols = highlight_fields if highlight_fields else essential_cols
        thin_side = Side(style="thin", color="CBD5E1")
        cell_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)
        align_rtl = Alignment(horizontal="right", vertical="center", wrap_text=False)
        align_center = Alignment(horizontal="center", vertical="center", wrap_text=False)
        align_wrap = Alignment(horizontal="right", vertical="center", wrap_text=True)

        text_cols = {"employeeNumber", "phone", "nationalId"}
        center_cols = {"employeeNumber", "age", "coursesCount", "dateOfBirth", "appointmentDate", "expectedRetirementDate", "tenureYears", "statusLabel", "genderLabel"}

        headers = [EXPORT_COLUMN_LABELS[c] for c in req_cols]
        ws.append(headers)
        ws.row_dimensions[1].height = 30
        col_max_lens = [len(h) for h in headers]

        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(1, col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = header_align
            cell.border = cell_border

        for row_idx, r in enumerate(rows, start=2):
            for col_idx, c in enumerate(req_cols, start=1):
                val = r.get(c, "")
                if c == "coursesDetails" and isinstance(val, list):
                    parts = []
                    for item in val:
                        t = item.get("title", "")
                        res = item.get("resultLabel", "")
                        s = item.get("startDate", "")
                        e = item.get("endDate", "")
                        label = f"{t} [{res}]" if res else t
                        if s and e:
                            parts.append(f"{label} (من {s} إلى {e})")
                        elif s:
                            parts.append(f"{label} (من {s})")
                        elif e:
                            parts.append(f"{label} (حتى {e})")
                        else:
                            parts.append(label)
                    cell_val: object = "\n".join(parts)
                elif val is None:
                    cell_val = ""
                else:
                    cell_val = val

                cell = ws.cell(row_idx, col_idx, value=cell_val)
                cell.font = body_font
                cell.border = cell_border
                if row_idx % 2 == 1:
                    cell.fill = zebra_fill
                if c in text_cols:
                    cell.number_format = "@"
                if c == "coursesDetails":
                    cell.alignment = align_wrap
                elif c in center_cols:
                    cell.alignment = align_center
                else:
                    cell.alignment = align_rtl

                disp_len = max((len(line) for line in str(cell_val).splitlines()), default=0)
                if disp_len > col_max_lens[col_idx - 1]:
                    col_max_lens[col_idx - 1] = disp_len

        for col_idx, max_len in enumerate(col_max_lens, start=1):
            ws.column_dimensions[get_column_letter(col_idx)].width = min(48, max(14, max_len + 5))

        if rows:
            last_col_letter = get_column_letter(len(req_cols))
            last_row = len(rows) + 1
            ws.auto_filter.ref = f"A1:{last_col_letter}{last_row}"

            # Dynamic Excel Conditional Formatting so highlights clear automatically when filled
            row_or_terms: list[str] = []
            for col_idx, c in enumerate(req_cols, start=1):
                if c not in target_check_cols:
                    continue
                col_letter = get_column_letter(col_idx)
                ws.conditional_formatting.add(
                    f"{col_letter}2:{col_letter}{last_row}",
                    FormulaRule(
                        formula=[f'OR(LEN(TRIM({col_letter}2))=0,TRIM({col_letter}2)="غير محدد")'],
                        stopIfTrue=True,
                        fill=cell_orange_fill,
                    ),
                )
                row_or_terms.append(f"LEN(TRIM(${col_letter}2))=0")
                row_or_terms.append(f'TRIM(${col_letter}2)="غير محدد"')
            if row_or_terms:
                ws.conditional_formatting.add(
                    f"A2:{last_col_letter}{last_row}",
                    FormulaRule(
                        formula=[f"OR({','.join(row_or_terms)})"],
                        stopIfTrue=False,
                        fill=row_orange_fill,
                    ),
                )

        out = io.BytesIO()
        wb.save(out)
        out.seek(0)

        resp = HttpResponse(
            out.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        resp["Content-Disposition"] = f'attachment; filename="MetroLMS_Workforce_{dt.date.today().isoformat()}.xlsx"'
        return resp
