"""Remove unused legacy demo OrganizationalDepartment seed rows (from 0004_seed_default_catalogs)."""
from django.db import migrations

LEGACY_DEMO_DEPARTMENTS = [
    "الإدارة العامة للتشغيل والتحكم المركزي",
    "مركز تدريب وإعداد القادة بمترو القاهرة",
    "إدارة تكنولوجيا المعلومات",
    "إدارة التدريب",
    "قطاع التشغيل",
    "قطاع صيانة الوحدات المتحركة — الخط الأول",
    "قطاع الصيانة",
    "قطاع خدمة العملاء",
    "قطاع الصيانة الكهربائية",
    "قطاع الإشارات والاتصالات",
    "قطاع الأمن",
    "قطاع الصيانة الميكانيكية",
    "الإدارة العامة",
]


def cleanup_unused_legacy_departments(apps, schema_editor):
    OrganizationalDepartment = apps.get_model("organization", "OrganizationalDepartment")
    UserOrganizationalDepartment = apps.get_model("organization", "UserOrganizationalDepartment")
    DepartmentJobTitle = apps.get_model("organization", "DepartmentJobTitle")
    JobTitle = apps.get_model("organization", "JobTitle")
    CourseAudienceDepartment = apps.get_model("courses", "CourseAudienceDepartment")

    # Delete legacy inactive demo departments (sector=None) only if completely unreferenced
    legacy_qs = OrganizationalDepartment.objects.filter(
        name_ar__in=LEGACY_DEMO_DEPARTMENTS,
        sector_id__isnull=True,
        is_active=False,
    )
    for dept in list(legacy_qs):
        if (
            UserOrganizationalDepartment.objects.filter(department=dept).exists()
            or CourseAudienceDepartment.objects.filter(department=dept).exists()
        ):
            continue
        JobTitle.objects.filter(department=dept).update(department=None)
        DepartmentJobTitle.objects.filter(department=dept).delete()
        dept.delete()


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("organization", "0017_cleanup_unused_legacy_job_and_leadership_seeds"),
        ("courses", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(cleanup_unused_legacy_departments, noop_reverse),
    ]
