"""Remove unused legacy demo JobTitle and LeadershipTitleCatalog seed rows (from 0004 & 0008)."""
from django.db import migrations

LEGACY_DEMO_JOB_TITLES = [
    "مدير عام أنظمة التشغيل",
    "كبير مدربي الإشارات والتحكم الآلي",
    "مدير النظام",
    "مهندس تدريب أول",
    "مهندس تشغيل",
    "سائق قطار",
    "مشرف محطة",
    "فني صيانة قطارات أول",
    "فني صيانة",
    "موظف خدمة عملاء",
    "مهندس كهرباء",
    "فني إشارات",
    "مشرف أمن",
    "مهندس ميكانيكا",
    "موظف إداري",
]

LEGACY_DEMO_LEADERSHIP_TITLES = [
    "رئيس قطاع / رئيس إدارة مركزية",
    "مدير إدارة",
    "رئيس قسم / رئيس وحدة",
    "قائد فريق / منسق",
]


def cleanup_unused_legacy_seeds(apps, schema_editor):
    JobTitle = apps.get_model("organization", "JobTitle")
    DepartmentJobTitle = apps.get_model("organization", "DepartmentJobTitle")
    UserJobTitle = apps.get_model("organization", "UserJobTitle")
    LeadershipTitleCatalog = apps.get_model("organization", "LeadershipTitleCatalog")
    User = apps.get_model("identity", "User")
    CourseAudienceJobTitle = apps.get_model("courses", "CourseAudienceJobTitle")
    CourseAudienceLeadership = apps.get_model("courses", "CourseAudienceLeadership")

    # 1. Remove unused legacy demo JobTitles (or detach stale inactive dept on used ones like "مشرف محطة")
    for title_ar in LEGACY_DEMO_JOB_TITLES:
        job = JobTitle.objects.select_related("department").filter(name_ar=title_ar).first()
        if job is None:
            continue
        has_users = UserJobTitle.objects.filter(job_title=job).exists()
        has_courses = CourseAudienceJobTitle.objects.filter(job_title=job).exists()
        if not has_users and not has_courses:
            DepartmentJobTitle.objects.filter(job_title=job).delete()
            job.delete()
        elif job.department is not None and not job.department.is_active and job.department.sector_id is None:
            old_dept_id = job.department_id
            job.department = None
            job.save(update_fields=["department"])
            if not UserJobTitle.objects.filter(job_title=job, department_id=old_dept_id).exists():
                DepartmentJobTitle.objects.filter(job_title=job, department_id=old_dept_id).delete()

    # 2. Remove unused legacy demo LeadershipTitles
    for lt_ar in LEGACY_DEMO_LEADERSHIP_TITLES:
        lt = LeadershipTitleCatalog.objects.filter(name_ar=lt_ar).first()
        if lt is None:
            continue
        has_users = User.objects.filter(leadership_title=lt_ar).exists()
        has_courses = CourseAudienceLeadership.objects.filter(leadership_title=lt_ar).exists()
        if not has_users and not has_courses:
            lt.delete()


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("organization", "0016_seed_imported_leadership_titles"),
        ("identity", "0015_seed_default_role_policies"),
        ("courses", "0005_courseaudienceleadership"),
    ]

    operations = [
        migrations.RunPython(cleanup_unused_legacy_seeds, noop_reverse),
    ]
