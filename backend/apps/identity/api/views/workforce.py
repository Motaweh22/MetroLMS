"""Admin Workforce Directory & Analytics endpoints (`GET /api/admin/workforce-directory`)."""
from __future__ import annotations

import csv
import datetime as dt
import io

from django.db.models import Exists, OuterRef, Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.views import APIView

from apps.identity.api.views.users import _gender_label_ar
from apps.identity.models import User
from apps.learning.models import Enrollment
from apps.organization.models import (
    HistoricalServiceTrainingRecord,
    JobTitle,
    OrganizationalDepartment,
    UserJobTitle,
    UserOrganizationalDepartment,
)
from shared.api import error_response, success_response
from shared.db import chunked_in_queryset_list

ALLOWED_ROLES = {"developer", "super_admin", "admin", "assistant_admin"}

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
    "appointmentDate": "تاريخ التعيين",
    "tenureYears": "سنوات الخدمة",
    "expectedRetirementDate": "التقاعد المتوقع",
    "educationalQualification": "المؤهل الدراسي",
    "coursesCount": "عدد الدورات",
    "phone": "الهاتف",
    "nationalId": "الرقم القومي",
    "email": "البريد الإلكتروني",
    "statusLabel": "الحالة",
    "isTemporaryLabel": "نوع التعاقد",
}


def _build_base_queryset(request: Request):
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

    sector_id = str(request.query_params.get("sectorId") or "").strip()
    if sector_id == "__external__":
        qs = qs.filter(registration_type="external_training")
    elif sector_id == "__unassigned__":
        qs = qs.filter(registration_type="internal_employee", user_departments__isnull=True)
    elif sector_id.isdigit():
        qs = qs.filter(
            registration_type="internal_employee",
            user_departments__department__sector_id=int(sector_id),
        ).distinct()

    dept_id = str(request.query_params.get("departmentId") or "").strip()
    if dept_id == "__unassigned__":
        qs = qs.filter(user_departments__isnull=True)
    elif dept_id.isdigit():
        qs = qs.filter(user_departments__department_id=int(dept_id)).distinct()

    job_id = str(request.query_params.get("jobTitleId") or "").strip()
    if job_id.isdigit():
        qs = qs.filter(user_job_titles__job_title_id=int(job_id)).distinct()

    line_id = str(request.query_params.get("metroLineId") or "").strip()
    if line_id.isdigit():
        qs = qs.filter(metro_line_id=int(line_id))

    status_filter = str(request.query_params.get("statusFilter") or "all").strip()
    if status_filter == "active":
        qs = qs.filter(status="Active")
    elif status_filter == "suspended":
        qs = qs.filter(status="Suspended")
    elif status_filter == "temporary":
        qs = qs.filter(is_temporary=True, registration_type="internal_employee")
    elif status_filter == "permanent":
        qs = qs.filter(is_temporary=False)

    gender = str(request.query_params.get("gender") or "all").strip().lower()
    if gender in {"male", "female"}:
        qs = qs.filter(gender=gender)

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
    training_filter = str(request.query_params.get("trainingFilter") or "all").strip()
    if training_filter == "has":
        qs = qs.filter(Q(Exists(has_enr)) | Q(Exists(has_hist)))
    elif training_filter == "none":
        qs = qs.filter(~Exists(has_enr) & ~Exists(has_hist))

    return qs


def _apply_kpi_and_sort(qs, request: Request, current_year: int):
    kpi = str(request.query_params.get("kpi") or "all").strip()
    if kpi == "hiredThisYear":
        qs = qs.filter(appointment_date__year=current_year)
    elif kpi == "retiringThisYear":
        qs = qs.filter(expected_retirement_date__year=current_year)

    sort_by = str(request.query_params.get("sortBy") or "id").strip()
    sort_dir = str(request.query_params.get("sortDir") or "asc").strip().lower()
    sort_field_map = {
        "id": "id",
        "employeeNumber": "employee_number",
        "name": "full_name",
        "appointmentDate": "appointment_date",
        "expectedRetirementDate": "expected_retirement_date",
        "dateOfBirth": "date_of_birth",
        "status": "status",
    }
    field = sort_field_map.get(sort_by, "id")
    prefix = "-" if sort_dir == "desc" else ""
    return qs.order_by(f"{prefix}{field}", "id")


def _hydrate_rows(user_list: list[User]) -> list[dict[str, object]]:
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
    for enr in chunked_in_queryset_list(
        Enrollment.objects.filter(source_grants__isnull=False).distinct(),
        "user_id",
        user_ids,
    ):
        enr_counts[enr.user_id] = enr_counts.get(enr.user_id, 0) + 1

    hist_counts: dict[int, int] = {}
    for hist in chunked_in_queryset_list(
        HistoricalServiceTrainingRecord.objects.all(),
        "user_id",
        user_ids,
    ):
        if hist.user_id is not None:
            hist_counts[hist.user_id] = hist_counts.get(hist.user_id, 0) + 1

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

        rows.append(
            {
                "id": str(u.id),
                "employeeNumber": u.employee_number or "",
                "name": u.full_name,
                "registrationType": getattr(u, "registration_type", "internal_employee") or "internal_employee",
                "isTemporary": is_temp,
                "isTemporaryLabel": "مؤقت" if is_temp else "دائم",
                "jobTitle": "متدرب خارجي" if is_ext else (j_obj.name_ar if j_obj else ""),
                "leadershipTitle": "" if is_ext else (u.leadership_title or ""),
                "sectorId": s_obj.id if s_obj else None,
                "sector": "متدرب خارجي" if is_ext else (s_obj.name_ar if s_obj else ""),
                "departmentId": d_obj.id if d_obj else None,
                "department": "" if is_ext else (d_obj.name_ar if d_obj else ""),
                "metroLine": "" if is_ext else (u.metro_line.name_ar if u.metro_line else ""),
                "gender": u.gender or "male",
                "genderLabel": _gender_label_ar(u.gender),
                "dateOfBirth": u.date_of_birth.isoformat() if u.date_of_birth else "",
                "appointmentDate": u.appointment_date.isoformat() if u.appointment_date else "",
                "tenureYears": tenure_years,
                "expectedRetirementDate": u.expected_retirement_date.isoformat() if u.expected_retirement_date else "",
                "educationalQualification": u.educational_qualification or "",
                "coursesCount": courses_total,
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
        base_qs = _build_base_queryset(request)

        # Dynamic KPIs reflecting base filters
        total_cnt = base_qs.count()
        active_cnt = base_qs.filter(status="Active").count()
        suspended_cnt = max(0, total_cnt - active_cnt)
        temp_cnt = base_qs.filter(is_temporary=True, registration_type="internal_employee").count()
        hired_cnt = base_qs.filter(appointment_date__year=current_year).count()
        retiring_cnt = base_qs.filter(expected_retirement_date__year=current_year).count()
        missing_retire_cnt = base_qs.filter(expected_retirement_date__isnull=True).count()

        filtered_qs = _apply_kpi_and_sort(base_qs, request, current_year)
        filtered_total = filtered_qs.count()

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
        rows = _hydrate_rows(page_users)

        retire_years = sorted(
            {
                d.year
                for d in User.objects.exclude(expected_retirement_date__isnull=True).values_list(
                    "expected_retirement_date", flat=True
                )
                if d is not None
            }
        )

        return success_response(
            {
                "currentYear": current_year,
                "kpis": {
                    "total": total_cnt,
                    "activeCount": active_cnt,
                    "suspendedCount": suspended_cnt,
                    "temporaryCount": temp_cnt,
                    "hiredThisYearCount": hired_cnt,
                    "retiringThisYearCount": retiring_cnt,
                    "missingRetirementCount": missing_retire_cnt,
                },
                "retireYears": retire_years,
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
    """GET /api/admin/workforce-directory/export — Export filtered rows with chosen columns as CSV."""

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
        rows = _hydrate_rows(users)

        buf = io.StringIO()
        buf.write("\ufeff")
        writer = csv.writer(buf)
        writer.writerow([EXPORT_COLUMN_LABELS[c] for c in req_cols])
        for r in rows:
            writer.writerow([r.get(c, "") for c in req_cols])

        resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="metrolms-workforce-{dt.date.today().isoformat()}.csv"'
        return resp
