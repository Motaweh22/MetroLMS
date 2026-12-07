"""Phase 2: Reset legacy flat org structure and seed official 10 Sectors + Managing Director grouping."""
from __future__ import annotations

from django.db import migrations, transaction

OFFICIAL_SECTORS = [
    (1, "قطاع الهندسة الكهربائية والميكانيكية", "Electrical & Mechanical Engineering Sector"),
    (2, "قطاع تشغيل خط أول", "Line 1 Operations Sector"),
    (3, "قطاع تشغيل خط ثاني", "Line 2 Operations Sector"),
    (4, "قطاع التحكم المركزي", "Central Control Sector"),
    (5, "قطاع الهندسة المدنية وخدمة السكة", "Civil Engineering & Track Maintenance Sector"),
    (6, "قطاع التسويق والإيرادات", "Marketing & Revenue Sector"),
    (7, "قطاع خدمات الدعم", "Support Services Sector"),
    (8, "قطاع الشئون الإدارية", "Administrative Affairs Sector"),
    (9, "قطاع الشئون المالية", "Financial Affairs Sector"),
    (10, "قطاع السلامة والجودة", "Safety & Quality Sector"),
]

MANAGING_DIRECTOR_GROUPING = (
    11,
    "يتبع العضو المنتدب",
    "Reports Directly to Managing Director",
)

MANAGING_DIRECTOR_DEPARTMENTS = [
    ("إدارة التخطيط الاستراتيجي والمكتب الفني", "Strategic Planning & Technical Office Department"),
    ("إدارة البحوث والتطوير", "Research & Development Department"),
    ("إدارة الإعلام والعلاقات العامة وخدمة المواطنين", "Media, Public Relations & Citizen Service Department"),
    ("إدارة المراجعة الداخلية", "Internal Audit Department"),
    ("إدارة مكتب العضو المنتدب", "Managing Director Office Department"),
    ("إدارة الأمن", "Security Department"),
    ("إدارة الشئون القانونية للتحقيقات والشكاوى", "Legal Affairs (Investigations & Complaints) Department"),
    ("إدارة الشئون القانونية للقضايا وتنفيذ الأحكام", "Legal Affairs (Litigation & Enforcement) Department"),
]


def reset_and_seed_org_structure(apps, schema_editor):
    Sector = apps.get_model("organization", "Sector")
    OrganizationalDepartment = apps.get_model("organization", "OrganizationalDepartment")
    JobTitle = apps.get_model("organization", "JobTitle")
    DepartmentJobTitle = apps.get_model("organization", "DepartmentJobTitle")
    UserOrganizationalDepartment = apps.get_model("organization", "UserOrganizationalDepartment")
    UserJobTitle = apps.get_model("organization", "UserJobTitle")
    DepartmentTrack = apps.get_model("organization", "DepartmentTrack")
    CourseAudienceDepartment = apps.get_model("courses", "CourseAudienceDepartment")
    CourseAudienceJobTitle = apps.get_model("courses", "CourseAudienceJobTitle")
    CourseAudienceSector = apps.get_model("courses", "CourseAudienceSector")

    with transaction.atomic():
        # 1. Clear dependent links in strict SQL Server composite FK order:
        #    UserJobTitle -> UserOrganizationalDepartment -> DepartmentJobTitle
        UserJobTitle.objects.all().delete()
        UserOrganizationalDepartment.objects.all().delete()
        DepartmentJobTitle.objects.all().delete()

        # 2. Clear course audience links to legacy departments/job titles and stale DEPT-* tracks
        CourseAudienceJobTitle.objects.all().delete()
        CourseAudienceDepartment.objects.all().delete()
        CourseAudienceSector.objects.all().delete()
        DepartmentTrack.objects.filter(department_code__startswith="DEPT-").delete()

        # 3. Remove legacy mixed JobTitle and OrganizationalDepartment catalog rows
        JobTitle.objects.all().delete()
        OrganizationalDepartment.objects.all().delete()
        Sector.objects.all().delete()

        # 4. Seed the 10 official Sectors
        for sort_order, name_ar, name_en in OFFICIAL_SECTORS:
            Sector.objects.create(
                name_ar=name_ar,
                name_en=name_en,
                is_official_sector=True,
                is_active=True,
                sort_order=sort_order,
            )

        # 5. Seed the platform grouping 'يتبع العضو المنتدب' (not an official sector)
        md_sort, md_ar, md_en = MANAGING_DIRECTOR_GROUPING
        md_group = Sector.objects.create(
            name_ar=md_ar,
            name_en=md_en,
            is_official_sector=False,
            is_active=True,
            sort_order=md_sort,
        )

        # 6. Seed the 8 departments reporting directly to the Managing Director
        for dept_ar, dept_en in MANAGING_DIRECTOR_DEPARTMENTS:
            OrganizationalDepartment.objects.create(
                name_ar=dept_ar,
                name_en=dept_en,
                sector=md_group,
                is_active=True,
            )


class Migration(migrations.Migration):
    dependencies = [
        ("organization", "0009_sector_jobtitle_is_active_and_more"),
        ("courses", "0015_courseaudiencesector"),
        ("identity", "0008_user_registration_type_alter_user_metro_line_and_more"),
    ]

    operations = [
        migrations.RunPython(reset_and_seed_org_structure, migrations.RunPython.noop),
    ]
