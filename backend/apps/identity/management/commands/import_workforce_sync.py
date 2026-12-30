"""Idempotent management command to sync new employees (by national_id) from MetroLMS_Platform_Import_Ready.xlsx."""
from __future__ import annotations

import datetime as dt
from pathlib import Path

import openpyxl
from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.core.management.base import BaseCommand
from django.db import transaction

from django.utils import timezone

from apps.identity.models import RolePolicy, User
from apps.identity.models.entities import compute_age
from shared.permissions import ROLE_DEFAULT_CAPABILITIES
from apps.organization.models import (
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


class Command(BaseCommand):
    help = "Import any new employees (by national_id) from MetroLMS_Platform_Import_Ready.xlsx."

    def add_arguments(self, parser) -> None:
        parser.add_argument(
            "--file",
            type=str,
            default="",
            help="Optional path to MetroLMS_Platform_Import_Ready.xlsx",
        )
        parser.add_argument(
            "--default-password",
            type=str,
            default="Metro@2027",
            help="Default password for newly imported users",
        )

    def handle(self, *args, **options) -> None:
        custom_file = str(options.get("file") or "").strip()
        if custom_file:
            excel_path = Path(custom_file)
        else:
            excel_path = Path(settings.BASE_DIR).parent / "data" / "MetroLMS_Platform_Import_Ready.xlsx"

        if not excel_path.exists():
            self.stdout.write(
                self.style.WARNING(f"[workforce-sync] Excel file not found at {excel_path}; skipping.")
            )
            return

        existing_nids = {
            str(n).strip()
            for n in User.objects.exclude(national_id__isnull=True)
            .exclude(national_id="")
            .values_list("national_id", flat=True)
        }
        existing_phones = {
            str(p).strip()
            for p in User.objects.exclude(phone_e164__isnull=True)
            .exclude(phone_e164="")
            .values_list("phone_e164", flat=True)
        }

        wb = openpyxl.load_workbook(excel_path, read_only=True, data_only=True)
        if "بيانات_العاملين_للمنصة" not in wb.sheetnames:
            self.stdout.write(
                self.style.WARNING("[workforce-sync] Sheet 'بيانات_العاملين_للمنصة' missing; skipping.")
            )
            wb.close()
            return

        ws_emp = wb["بيانات_العاملين_للمنصة"]
        ws_trn = wb["السجل_التدريبي"] if "السجل_التدريبي" in wb.sheetnames else None

        candidate_rows = []
        total_scanned = 0
        for row in ws_emp.iter_rows(min_row=2, values_only=True):
            total_scanned += 1
            nid = str(row[3] or "").strip() if len(row) > 3 else ""
            phone = _norm_phone(row[2]) if len(row) > 2 else ""
            full_name = str(row[1] or "").strip() if len(row) > 1 else ""
            dob = _parse_date(row[6]) if len(row) > 6 else None
            if not full_name or not phone or not nid or dob is None:
                continue
            if nid in existing_nids or phone in existing_phones:
                continue
            existing_nids.add(nid)
            existing_phones.add(phone)
            candidate_rows.append((row, emp_no := (str(row[0]).strip() if row[0] is not None and str(row[0]).strip() else None), full_name, phone, nid, dob))

        if not candidate_rows:
            wb.close()
            # Ensure any leadership titles already stored on users exist in LeadershipTitleCatalog
            existing_lt = {l.name_ar.strip() for l in LeadershipTitleCatalog.objects.all()}
            missing_lt = []
            for raw_lt in (
                User.objects.exclude(leadership_title__isnull=True)
                .exclude(leadership_title="")
                .values_list("leadership_title", flat=True)
                .distinct()
            ):
                clean_lt = (raw_lt or "").strip()
                if clean_lt and clean_lt not in existing_lt:
                    LeadershipTitleCatalog.objects.get_or_create(
                        name_ar=clean_lt,
                        defaults={"is_active": True},
                    )
                    existing_lt.add(clean_lt)
                    missing_lt.append(clean_lt)
            if missing_lt:
                self.stdout.write(
                    self.style.SUCCESS(
                        f"[workforce-sync] Backfilled {len(missing_lt)} missing leadership titles into catalog."
                    )
                )
            self.stdout.write(
                f"[workforce-sync] No new national_id records found (scanned={total_scanned})."
            )
            return

        self.stdout.write(
            f"[workforce-sync] Found {len(candidate_rows)} new national_id records to import (scanned={total_scanned})."
        )

        # Ensure canonical RolePolicy rows exist on fresh databases before bulk-creating trainee accounts
        now = timezone.now()
        for role_key, caps in ROLE_DEFAULT_CAPABILITIES.items():
            RolePolicy.objects.get_or_create(
                role_key=role_key,
                defaults={
                    "default_capabilities_json": sorted(caps),
                    "updated_at": now,
                    "updated_by": "import_workforce_sync",
                },
            )

        password_hash = make_password(str(options.get("default_password") or "Metro@2027"))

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

        users_to_create: list[User] = []
        pending_links: list[tuple[str, OrganizationalDepartment | None, JobTitle | None]] = []

        for row, emp_no, full_name, phone, nid, dob in candidate_rows:
            email = str(row[4]).strip() if len(row) > 4 and row[4] is not None and str(row[4]).strip() else None
            gender_ar = str(row[5] or "").strip() if len(row) > 5 else ""
            gender = "female" if gender_ar == "أنثى" else "male"

            hire_date = (_parse_date(row[7]) if len(row) > 7 else None) or _add_years(dob, 22)
            expected_retire = _add_years(dob, 60)

            qual_type = str(row[8] or "").strip() if len(row) > 8 else ""
            spec = str(row[9] or "").strip() if len(row) > 9 else ""
            if qual_type and spec:
                edu_qual = f"{qual_type} - {spec}"
            elif qual_type:
                edu_qual = qual_type
            else:
                edu_qual = "غير محدد"

            marital_ar = str(row[13] or "").strip() if len(row) > 13 else ""
            marital_obj = marital_by_ar.get(marital_ar) or default_marital

            mil_ar = str(row[14] or "").strip() if len(row) > 14 else ""
            mil_obj = military_by_ar.get(mil_ar) or (
                default_military_female if gender == "female" else default_military_male
            )

            address = (str(row[15] or "").strip() if len(row) > 15 else "") or "مترو الأنفاق"
            reg_ar = str(row[16] or "").strip() if len(row) > 16 else ""
            reg_type = "external_training" if "خارج" in reg_ar else "internal_employee"

            sector_ar = str(row[17] or "").strip() if len(row) > 17 else ""
            dept_ar = str(row[18] or "").strip() if len(row) > 18 else ""
            job_ar = str(row[19] or "").strip() if len(row) > 19 else ""
            lead_ar = str(row[20] or "").strip() if len(row) > 20 else ""
            line_ar = str(row[21] or "").strip() if len(row) > 21 else ""
            contract_ar = str(row[22] or "").strip() if len(row) > 22 else ""
            status_ar = str(row[23] or "").strip() if len(row) > 23 else ""

            is_temp = contract_ar == "مؤقت"
            status_val = "Suspended" if "غير" in status_ar or "موقوف" in status_ar else "Active"

            metro_line = None
            if line_ar:
                metro_line = line_by_ar.get(line_ar)
                if metro_line is None:
                    metro_line, _ = MetroLine.objects.get_or_create(
                        name_ar=line_ar,
                        defaults={"is_active": True},
                    )
                    line_by_ar[line_ar] = metro_line

            leadership_str = None
            if lead_ar:
                leadership_obj = leadership_by_ar.get(lead_ar)
                if leadership_obj is None:
                    leadership_obj, _ = LeadershipTitleCatalog.objects.get_or_create(
                        name_ar=lead_ar,
                        defaults={"is_active": True},
                    )
                    leadership_by_ar[lead_ar] = leadership_obj
                leadership_str = leadership_obj.name_ar

            sector_obj = None
            if sector_ar:
                sector_obj = sector_by_ar.get(sector_ar)
                if sector_obj is None:
                    sector_obj, _ = Sector.objects.get_or_create(
                        name_ar=sector_ar,
                        defaults={"is_active": True},
                    )
                    sector_by_ar[sector_ar] = sector_obj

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
                    dept_by_name[dept_ar] = dept_obj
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
                    password=password_hash,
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
                    age=compute_age(dob),
                    expected_retirement_date=expected_retire,
                    metro_line=metro_line,
                    registration_type=reg_type,
                    is_temporary=is_temp,
                    email=email,
                    employee_number=emp_no,
                    leadership_title=leadership_str[:100] if leadership_str else None,
                )
            )
            pending_links.append((nid, dept_obj, job_obj))

        with transaction.atomic():
            for i in range(0, len(users_to_create), 50):
                User.objects.bulk_create(users_to_create[i : i + 50], batch_size=50)

            inserted_nids = [n for n, _, _ in pending_links]
            nid_to_user_id: dict[str, int] = {}
            for i in range(0, len(inserted_nids), 500):
                batch_nids = inserted_nids[i : i + 500]
                for n_val, uid_val in User.objects.filter(national_id__in=batch_nids).values_list("national_id", "id"):
                    nid_to_user_id[n_val] = uid_val

            new_user_ids = set(nid_to_user_id.values())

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

            hist_records: list[HistoricalServiceTrainingRecord] = []
            if ws_trn is not None and new_user_ids:
                emp_no_to_uid: dict[str, int] = {}
                name_to_uid: dict[str, int] = {}
                new_uid_list = list(new_user_ids)
                for i in range(0, len(new_uid_list), 500):
                    for uid_val, emp_val, name_val in User.objects.filter(id__in=new_uid_list[i : i + 500]).values_list(
                        "id", "employee_number", "full_name"
                    ):
                        if emp_val:
                            emp_no_to_uid[emp_val] = uid_val
                        if name_val:
                            name_to_uid[name_val] = uid_val

                for trow in ws_trn.iter_rows(min_row=2, values_only=True):
                    t_emp = str(trow[0]).strip() if trow[0] is not None and str(trow[0]).strip() else None
                    t_name = str(trow[1] or "").strip() if len(trow) > 1 else ""
                    t_course = str(trow[2] or "").strip() if len(trow) > 2 else ""
                    if not t_course:
                        continue
                    uid = (emp_no_to_uid.get(t_emp) if t_emp else None) or name_to_uid.get(t_name)
                    if not uid or uid not in new_user_ids:
                        continue
                    t_date = _parse_date(trow[4]) if len(trow) > 4 else None
                    t_place = (str(trow[5] or "").strip() if len(trow) > 5 else "") or "معهد تدريب مترو الأنفاق"
                    t_cert = (str(trow[6] or "").strip() if len(trow) > 6 else "") or None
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

        wb.close()
        self.stdout.write(
            self.style.SUCCESS(
                f"[workforce-sync] Imported {len(users_to_create)} new users, "
                f"{len(dept_links)} dept links, {len(job_links)} job links, "
                f"{len(hist_records)} training records."
            )
        )
