"""Idempotently merge 'قطاع تشغيل خط أول' and 'قطاع تشغيل خط ثاني' into 'قطاع التشغيل'."""
from __future__ import annotations

from django.db import migrations, transaction

OPERATIONS_SECTOR_NAME = "قطاع التشغيل"
OPERATIONS_SECTOR_EN = "Operations Sector"

OPERATIONS_DEPTS = [
    "الإدارة العامة لحركة القطارات",
    "الإدارة العامة لمحطات الركاب",
    "الإدارة العامة للوحدات المتحركة",
    "الإدارة العامة للمعامل الإلكترونية",
    "الإدارة العامة لأنظمة القيادة",
]

SECTOR_SORT_ORDER = [
    "قطاع الهندسة الكهربائية والميكانيكية",
    "قطاع التشغيل",
    "قطاع التحكم المركزي",
    "قطاع الهندسة المدنية وخدمة السكة",
    "قطاع التسويق والإيرادات",
    "قطاع خدمات الدعم",
    "قطاع الشئون الإدارية",
    "قطاع الشئون المالية",
    "قطاع السلامة والجودة",
    "يتبع العضو المنتدب",
]


def merge_operations_sectors(apps, schema_editor):
    Sector = apps.get_model("organization", "Sector")
    OrganizationalDepartment = apps.get_model("organization", "OrganizationalDepartment")
    UserOrganizationalDepartment = apps.get_model("organization", "UserOrganizationalDepartment")
    UserJobTitle = apps.get_model("organization", "UserJobTitle")
    DepartmentJobTitle = apps.get_model("organization", "DepartmentJobTitle")
    JobTitle = apps.get_model("organization", "JobTitle")
    DepartmentTrack = apps.get_model("organization", "DepartmentTrack")
    CourseAudienceDepartment = apps.get_model("courses", "CourseAudienceDepartment")
    CourseAudienceSector = apps.get_model("courses", "CourseAudienceSector")

    with transaction.atomic():
        sec_ops = Sector.objects.filter(name_ar=OPERATIONS_SECTOR_NAME).first()
        sec_l1 = Sector.objects.filter(name_ar="قطاع تشغيل خط أول").first()
        sec_l2 = Sector.objects.filter(name_ar="قطاع تشغيل خط ثاني").first()

        if sec_ops is None and sec_l1 is not None:
            sec_l1.name_ar = OPERATIONS_SECTOR_NAME
            sec_l1.name_en = OPERATIONS_SECTOR_EN
            sec_l1.is_official_sector = True
            sec_l1.is_active = True
            sec_l1.sort_order = 2
            sec_l1.save()
            sec_ops = sec_l1
            sec_l1 = None
        elif sec_ops is None:
            sec_ops = Sector.objects.create(
                name_ar=OPERATIONS_SECTOR_NAME,
                name_en=OPERATIONS_SECTOR_EN,
                is_official_sector=True,
                is_active=True,
                sort_order=2,
            )

        # Ensure the 5 unique operations departments exist under قطاع التشغيل
        target_dept_by_name = {}
        for d_name in OPERATIONS_DEPTS:
            d_obj, _ = OrganizationalDepartment.objects.update_or_create(
                sector=sec_ops,
                name_ar=d_name,
                defaults={"is_active": True},
            )
            target_dept_by_name[d_name] = d_obj

        # Migrate references from any legacy line-specific operations sectors (L1 if duplicate, L2)
        for old_sec in [s for s in (sec_l1, sec_l2) if s is not None and s.id != sec_ops.id]:
            for old_dept in list(OrganizationalDepartment.objects.filter(sector=old_sec)):
                target_dept = target_dept_by_name.get(old_dept.name_ar)
                if target_dept is None:
                    # Move unknown custom department under sec_ops
                    if not OrganizationalDepartment.objects.filter(sector=sec_ops, name_ar=old_dept.name_ar).exists():
                        old_dept.sector = sec_ops
                        old_dept.save(update_fields=["sector"])
                        continue
                    target_dept = OrganizationalDepartment.objects.get(sector=sec_ops, name_ar=old_dept.name_ar)

                if target_dept.id != old_dept.id:
                    # Reassign JobTitle & DepartmentJobTitle
                    for jt in JobTitle.objects.filter(department=old_dept):
                        jt.department = target_dept
                        jt.save(update_fields=["department"])
                    for djt in DepartmentJobTitle.objects.filter(department=old_dept):
                        DepartmentJobTitle.objects.get_or_create(department=target_dept, job_title_id=djt.job_title_id)
                    # Reassign UserOrganizationalDepartment + UserJobTitle in composite FK safe order
                    old_ujts = list(UserJobTitle.objects.filter(department=old_dept))
                    UserJobTitle.objects.filter(department=old_dept).delete()
                    for uod in list(UserOrganizationalDepartment.objects.filter(department=old_dept)):
                        UserOrganizationalDepartment.objects.get_or_create(user_id=uod.user_id, department=target_dept)
                    UserOrganizationalDepartment.objects.filter(department=old_dept).delete()
                    for ujt in old_ujts:
                        DepartmentJobTitle.objects.get_or_create(department=target_dept, job_title_id=ujt.job_title_id)
                        UserJobTitle.objects.get_or_create(
                            user_id=ujt.user_id,
                            department=target_dept,
                            job_title_id=ujt.job_title_id,
                        )
                    DepartmentJobTitle.objects.filter(department=old_dept).delete()
                    for cad in list(CourseAudienceDepartment.objects.filter(department=old_dept)):
                        CourseAudienceDepartment.objects.get_or_create(course_id=cad.course_id, department=target_dept)
                    CourseAudienceDepartment.objects.filter(department=old_dept).delete()
                    DepartmentTrack.objects.filter(department_code=f"DEPT-{old_dept.id}").delete()
                    old_dept.delete()

            for cas in list(CourseAudienceSector.objects.filter(sector=old_sec)):
                CourseAudienceSector.objects.get_or_create(course_id=cas.course_id, sector=sec_ops)
            CourseAudienceSector.objects.filter(sector=old_sec).delete()
            DepartmentTrack.objects.filter(department_code=f"SECTOR-{old_sec.id}").delete()
            old_sec.delete()

        # Re-normalize sort_order 1..10
        for idx, s_name in enumerate(SECTOR_SORT_ORDER, start=1):
            Sector.objects.filter(name_ar=s_name).update(sort_order=idx)


class Migration(migrations.Migration):
    dependencies = [
        ("organization", "0014_rename_general_departments"),
        ("courses", "0015_courseaudiencesector"),
    ]

    operations = [
        migrations.RunPython(merge_operations_sectors, migrations.RunPython.noop),
    ]
