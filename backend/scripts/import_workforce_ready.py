"""Import employees & historical training records from data/MetroLMS_Platform_Import_Ready.xlsx."""
from __future__ import annotations

import datetime as dt
import os
import sys
from pathlib import Path

import openpyxl

ROOT_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT_DIR / "backend"
sys.path.insert(0, str(BACKEND_DIR))
venv_site = BACKEND_DIR / ".venv" / "Lib" / "site-packages"
if venv_site.exists():
    sys.path.insert(0, str(venv_site))

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.production")

import django  # noqa: E402

django.setup()

from django.contrib.auth.hashers import make_password  # noqa: E402
from django.db import transaction  # noqa: E402

from apps.identity.models import User  # noqa: E402
from apps.organization.models import (  # noqa: E402
    DepartmentJobTitle,
    HistoricalServiceTrainingRecord,
    JobTitle,
    LeadershipTitleCatalog,
    MetroLine,
    OrganizationalDepartment,
    Sector,
    UserJobTitle,
    UserOrganizationalDepartment,
)

MaritalStatusCatalog = User._meta.get_field("marital_status").related_model
MilitaryStatusCatalog = User._meta.get_field("military_service_status").related_model

EXCEL_PATH = ROOT_DIR / "data" / "MetroLMS_Platform_Import_Ready.xlsx"
DEMO_PASSWORD_HASH = make_password("Metro@2027")


def _parse_date(val) -> dt.date | None:
    if val is None:
        return None
    if isinstance(val, dt.datetime):
        return val.date()
    if isinstance(val, dt.date):
        return val
    s = str(val).strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return dt.datetime.strptime(s[:10], fmt).date()
        except ValueError:
            continue
    return None


def _add_years(d: dt.date, years: int) -> dt.date:
    try:
        return d.replace(year=d.year + years)
    except ValueError:
        return d.replace(year=d.year + years, day=28)


def _norm_phone(val) -> str:
    s = str(val or "").strip()
    if not s:
        return ""
    if s.startswith("+"):
        return s
    if s.startswith("0"):
        return "+2" + s
    return "+20" + s


def main() -> None:
    wb = openpyxl.load_workbook(EXCEL_PATH, read_only=True, data_only=True)
    ws_emp = wb["بيانات_العاملين_للمنصة"]
    ws_trn = wb["السجل_التدريبي"]

    marital_by_ar = {m.name_ar.strip(): m for m in MaritalStatusCatalog.objects.all()}
    marital_by_code = {m.code.strip(): m for m in MaritalStatusCatalog.objects.all()}
    default_marital = marital_by_code.get("married") or next(iter(marital_by_ar.values()))

    military_by_ar = {m.name_ar.strip(): m for m in MilitaryStatusCatalog.objects.all()}
    military_by_code = {m.code.strip(): m for m in MilitaryStatusCatalog.objects.all()}
    default_military_male = military_by_code.get("completed") or next(iter(military_by_ar.values()))
    default_military_female = military_by_code.get("not_applicable") or default_military_male

    line_by_ar = {l.name_ar.strip(): l for l in MetroLine.objects.all()}
    sector_by_ar = {s.name_ar.strip(): s for s in Sector.objects.all()}
    dept_by_key = {
        (d.sector_id, d.name_ar.strip()): d
        for d in OrganizationalDepartment.objects.all()
    }
    dept_by_name = {d.name_ar.strip(): d for d in OrganizationalDepartment.objects.all()}
    leadership_by_ar = {l.name_ar.strip(): l for l in LeadershipTitleCatalog.objects.all()}
    job_by_ar = {j.name_ar.strip(): j for j in JobTitle.objects.all()}

    existing_phones = set(User.objects.values_list("phone_e164", flat=True))
    existing_nids = set(User.objects.values_list("national_id", flat=True))

    users_to_create: list[User] = []
    pending_links: list[tuple[str, OrganizationalDepartment | None, JobTitle | None]] = []
    skipped = 0

    for row in ws_emp.iter_rows(min_row=2, values_only=True):
        emp_no = str(row[0]).strip() if row[0] is not None and str(row[0]).strip() else None
        full_name = str(row[1] or "").strip()
        phone = _norm_phone(row[2])
        nid = str(row[3] or "").strip()
        email = str(row[4]).strip() if row[4] is not None and str(row[4]).strip() else None
        gender_ar = str(row[5] or "").strip()
        gender = "female" if gender_ar == "أنثى" else "male"

        dob = _parse_date(row[6])
        if not full_name or not phone or not nid or dob is None:
            skipped += 1
            continue
        if phone in existing_phones or nid in existing_nids:
            skipped += 1
            continue
        existing_phones.add(phone)
        existing_nids.add(nid)

        hire_date = _parse_date(row[7]) or _add_years(dob, 22)
        expected_retire = _add_years(dob, 60)

        qual_type = str(row[8] or "").strip()
        spec = str(row[9] or "").strip()
        if qual_type and spec:
            edu_qual = f"{qual_type} - {spec}"
        elif qual_type:
            edu_qual = qual_type
        else:
            edu_qual = "غير محدد"

        marital_ar = str(row[13] or "").strip()
        marital_obj = marital_by_ar.get(marital_ar) or default_marital

        mil_ar = str(row[14] or "").strip()
        mil_obj = military_by_ar.get(mil_ar) or (
            default_military_female if gender == "female" else default_military_male
        )

        address = str(row[15] or "").strip() or "مترو الأنفاق"
        reg_ar = str(row[16] or "").strip()
        reg_type = "external_training" if "خارج" in reg_ar else "internal_employee"

        sector_ar = str(row[17] or "").strip()
        dept_ar = str(row[18] or "").strip()
        job_ar = str(row[19] or "").strip()
        lead_ar = str(row[20] or "").strip()
        line_ar = str(row[21] or "").strip()
        contract_ar = str(row[22] or "").strip()
        status_ar = str(row[23] or "").strip()

        is_temp = contract_ar == "مؤقت"
        status_val = "Suspended" if "غير" in status_ar or "موقوف" in status_ar else "Active"
        metro_line = line_by_ar.get(line_ar)
        leadership_obj = leadership_by_ar.get(lead_ar) if lead_ar else None

        sector_obj = sector_by_ar.get(sector_ar)
        dept_obj: OrganizationalDepartment | None = None
        if dept_ar:
            if sector_obj:
                dept_obj = dept_by_key.get((sector_obj.id, dept_ar))
            if dept_obj is None:
                dept_obj = dept_by_name.get(dept_ar)
            if dept_obj is None and sector_obj is not None:
                dept_obj, _ = OrganizationalDepartment.objects.get_or_create(
                    sector=sector_obj,
                    name_ar=dept_ar,
                    defaults={"is_active": True},
                )
                dept_by_key[(sector_obj.id, dept_ar)] = dept_obj
        elif sector_obj is not None:
            fallback_name = "غير محدد"
            dept_obj = dept_by_key.get((sector_obj.id, fallback_name))
            if dept_obj is None:
                dept_obj, _ = OrganizationalDepartment.objects.get_or_create(
                    sector=sector_obj,
                    name_ar=fallback_name,
                    defaults={"name_en": "Unspecified", "is_active": True},
                )
                dept_by_key[(sector_obj.id, fallback_name)] = dept_obj

        job_obj: JobTitle | None = None
        if job_ar:
            job_obj = job_by_ar.get(job_ar)
            if job_obj is None:
                job_obj, _ = JobTitle.objects.get_or_create(
                    name_ar=job_ar,
                    defaults={"is_active": True},
                )
                job_by_ar[job_ar] = job_obj

        users_to_create.append(
            User(
                phone_e164=phone,
                password=DEMO_PASSWORD_HASH,
                role_id="trainee",
                status=status_val,
                full_name=full_name,
                gender=gender,
                national_id=nid,
                marital_status=marital_obj,
                appointment_date=hire_date,
                military_service_status=mil_obj,
                educational_qualification=edu_qual[:255],
                address=address[:255],
                date_of_birth=dob,
                expected_retirement_date=expected_retire,
                metro_line=metro_line,
                registration_type=reg_type,
                is_temporary=is_temp,
                email=email,
                employee_number=emp_no,
                leadership_title=leadership_obj,
            )
        )
        pending_links.append((nid, dept_obj, job_obj))

    print(f"Prepared {len(users_to_create)} users to insert (skipped={skipped}).")

    with transaction.atomic():
        for i in range(0, len(users_to_create), 50):
            User.objects.bulk_create(users_to_create[i : i + 50], batch_size=50)

        nid_to_user_id = dict(
            User.objects.filter(national_id__in=[n for n, _, _ in pending_links]).values_list("national_id", "id")
        )
        dept_links: list[UserOrganizationalDepartment] = []
        job_links: list[UserJobTitle] = []
        for nid, dept_obj, job_obj in pending_links:
            uid = nid_to_user_id.get(nid)
            if not uid:
                continue
            if dept_obj is not None:
                dept_links.append(UserOrganizationalDepartment(user_id=uid, department=dept_obj))
                if job_obj is not None:
                    job_links.append(UserJobTitle(user_id=uid, department=dept_obj, job_title=job_obj))

        for i in range(0, len(dept_links), 200):
            UserOrganizationalDepartment.objects.bulk_create(dept_links[i : i + 200], batch_size=200)

        existing_dept_jobs = set(DepartmentJobTitle.objects.values_list("department_id", "job_title_id"))
        new_dept_jobs = [
            DepartmentJobTitle(department_id=did, job_title_id=jid)
            for did, jid in {(jl.department_id, jl.job_title_id) for jl in job_links}
            if (did, jid) not in existing_dept_jobs
        ]
        for i in range(0, len(new_dept_jobs), 200):
            DepartmentJobTitle.objects.bulk_create(new_dept_jobs[i : i + 200], batch_size=200)

        for i in range(0, len(job_links), 200):
            UserJobTitle.objects.bulk_create(job_links[i : i + 200], batch_size=200)

        # Import HistoricalServiceTrainingRecord
        emp_no_to_uid = {
            emp: uid
            for emp, uid in User.objects.exclude(employee_number__isnull=True).values_list("employee_number", "id")
        }
        name_to_uid = {
            name: uid
            for name, uid in User.objects.values_list("full_name", "id")
        }

        hist_records: list[HistoricalServiceTrainingRecord] = []
        for trow in ws_trn.iter_rows(min_row=2, values_only=True):
            t_emp = str(trow[0]).strip() if trow[0] is not None and str(trow[0]).strip() else None
            t_name = str(trow[1] or "").strip()
            t_course = str(trow[2] or "").strip()
            if not t_course:
                continue
            uid = (emp_no_to_uid.get(t_emp) if t_emp else None) or name_to_uid.get(t_name)
            if not uid:
                continue
            t_date = _parse_date(trow[4])
            t_place = str(trow[5] or "").strip() or "معهد تدريب مترو الأنفاق"
            t_cert = str(trow[6] or "").strip() or None
            hist_records.append(
                HistoricalServiceTrainingRecord(
                    user_id=uid,
                    course_name=t_course[:255],
                    providing_organization=t_place[:255],
                    completion_date=t_date,
                    certificate_info_or_notes=t_cert[:255] if t_cert else None,
                )
            )
        for i in range(0, len(hist_records), 500):
            HistoricalServiceTrainingRecord.objects.bulk_create(hist_records[i : i + 500], batch_size=500)

    print(
        f"DONE! Total DB users: {User.objects.count()} | "
        f"DeptLinks: {len(dept_links)} | JobLinks: {len(job_links)} | "
        f"TrainingRecords: {len(hist_records)}"
    )


if __name__ == "__main__":
    main()
