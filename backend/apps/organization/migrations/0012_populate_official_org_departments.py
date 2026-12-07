"""Idempotently populate the approved 9 official Sectors (31 departments) and
'يتبع العضو المنتدب' grouping (8 departments), while soft-deactivating legacy records."""
from __future__ import annotations

from django.db import migrations, transaction

OFFICIAL_SECTORS_AND_DEPARTMENTS = [
    (
        1,
        "قطاع الهندسة الكهربائية والميكانيكية",
        "Electrical & Mechanical Engineering Sector",
        [
            "إدارة صيانة نظم الاتصالات",
            "إدارة صيانة معدات التذاكر",
            "إدارة صيانة الشبكة الهوائية للجر الكهربائي",
            "إدارة صيانة وتشغيل المحطات الكهربائية",
            "إدارة صيانة القوى الكهربائية",
            "إدارة صيانة الكهرباء الميكانيكية",
            "إدارة السلامة والصحة والأجهزة الأمنية",
            "إدارة صيانة الإشارات",
            "إدارة صيانة أجهزة التحكم",
            "إدارة تكنولوجيا المعلومات",
            "إدارة تخطيط وتطوير نظم المعلومات والتحول الرقمي",
        ],
    ),
    (
        2,
        "قطاع التشغيل",
        "Operations Sector",
        [
            "إدارة حركة القطارات",
            "إدارة محطات الركاب",
            "إدارة الوحدات المتحركة",
            "إدارة المعامل الإلكترونية",
            "إدارة أنظمة القيادة",
        ],
    ),
    (
        3,
        "قطاع التحكم المركزي",
        "Central Control Sector",
        [
            "إدارة التحكم المركزي",
            "إدارة الأزمات والكوارث",
        ],
    ),
    (
        4,
        "قطاع الهندسة المدنية وخدمة السكة",
        "Civil Engineering & Track Maintenance Sector",
        [
            "إدارة صيانة الأعمال المدنية",
            "إدارة صيانة هندسة السكة",
        ],
    ),
    (
        5,
        "قطاع التسويق والإيرادات",
        "Marketing & Revenue Sector",
        [
            "إدارة إيرادات الركاب",
            "إدارة الإيرادات التجارية",
            "إدارة التسويق وخدمة العملاء",
        ],
    ),
    (
        6,
        "قطاع خدمات الدعم",
        "Support Services Sector",
        [
            "إدارة الشئون الطبية",
            "إدارة المشتريات والمخازن",
            "إدارة التدريب",
        ],
    ),
    (
        7,
        "قطاع الشئون الإدارية",
        "Administrative Affairs Sector",
        [
            "إدارة الشئون الإدارية",
        ],
    ),
    (
        8,
        "قطاع الشئون المالية",
        "Financial Affairs Sector",
        [
            "إدارة الشئون المالية",
            "إدارة التخطيط والمتابعة والتمويل الاستثماري",
        ],
    ),
    (
        9,
        "قطاع السلامة والجودة",
        "Safety & Quality Sector",
        [
            "إدارة السلامة والصحة المهنية والدفاع المدني",
            "إدارة سلامة وجودة عمليات التشغيل والبيئة الأساسية",
        ],
    ),
]

MANAGING_DIRECTOR_GROUPING = (
    10,
    "يتبع العضو المنتدب",
    "Reports Directly to Managing Director",
    [
        "إدارة التخطيط الاستراتيجي والمكتب الفني",
        "إدارة البحوث والتطوير",
        "إدارة الإعلام والعلاقات العامة وخدمة المواطنين",
        "إدارة المراجعة الداخلية",
        "إدارة مكتب العضو المنتدب",
        "إدارة الأمن",
        "إدارة الشئون القانونية للتحقيقات والشكاوى",
        "إدارة الشئون القانونية للقضايا وتنفيذ الأحكام",
    ],
)


def populate_official_org_departments(apps, schema_editor):
    Sector = apps.get_model("organization", "Sector")
    OrganizationalDepartment = apps.get_model("organization", "OrganizationalDepartment")

    approved_sector_ids: list[int] = []
    approved_dept_ids: list[int] = []

    with transaction.atomic():
        for sort_order, name_ar, name_en, dept_names in OFFICIAL_SECTORS_AND_DEPARTMENTS:
            sector, _ = Sector.objects.update_or_create(
                name_ar=name_ar,
                defaults={
                    "name_en": name_en,
                    "is_official_sector": True,
                    "is_active": True,
                    "sort_order": sort_order,
                },
            )
            approved_sector_ids.append(sector.id)
            for dept_ar in dept_names:
                dept, _ = OrganizationalDepartment.objects.update_or_create(
                    sector=sector,
                    name_ar=dept_ar,
                    defaults={"is_active": True},
                )
                approved_dept_ids.append(dept.id)

        md_sort, md_ar, md_en, md_depts = MANAGING_DIRECTOR_GROUPING
        md_group, _ = Sector.objects.update_or_create(
            name_ar=md_ar,
            defaults={
                "name_en": md_en,
                "is_official_sector": False,
                "is_active": True,
                "sort_order": md_sort,
            },
        )
        approved_sector_ids.append(md_group.id)
        for dept_ar in md_depts:
            dept, _ = OrganizationalDepartment.objects.update_or_create(
                sector=md_group,
                name_ar=dept_ar,
                defaults={"is_active": True},
            )
            approved_dept_ids.append(dept.id)

        # Soft-deactivate legacy/unapproved sectors and departments without deleting referenced records
        Sector.objects.exclude(id__in=approved_sector_ids).filter(is_active=True).update(
            is_active=False
        )
        OrganizationalDepartment.objects.exclude(id__in=approved_dept_ids).filter(
            is_active=True
        ).update(is_active=False)


class Migration(migrations.Migration):
    dependencies = [
        ("organization", "0011_alter_organizationaldepartment_name_ar_and_more"),
    ]

    operations = [
        migrations.RunPython(populate_official_org_departments, migrations.RunPython.noop),
    ]
