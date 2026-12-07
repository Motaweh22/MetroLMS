"""Idempotently populate the 10 official Sectors, 34 Sector Departments, and 8 Managing Director Departments."""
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
        "قطاع تشغيل خط أول",
        "Line 1 Operations Sector",
        [
            "إدارة حركة القطارات",
            "إدارة محطات الركاب",
            "إدارة الوحدات المتحركة",
            "إدارة المعامل الإلكترونية",
        ],
    ),
    (
        3,
        "قطاع تشغيل خط ثاني",
        "Line 2 Operations Sector",
        [
            "إدارة حركة القطارات",
            "إدارة محطات الركاب",
            "إدارة الوحدات المتحركة",
        ],
    ),
    (
        4,
        "قطاع التحكم المركزي",
        "Central Control Sector",
        [
            "إدارة التحكم المركزي للخط الأول والثاني",
        ],
    ),
    (
        5,
        "قطاع الهندسة المدنية وخدمة السكة",
        "Civil Engineering & Track Maintenance Sector",
        [
            "إدارة صيانة الأعمال المدنية والإنشاءات",
            "إدارة صيانة السكة",
        ],
    ),
    (
        6,
        "قطاع التسويق والإيرادات",
        "Marketing & Revenue Sector",
        [
            "إدارة التذاكر والإيرادات",
            "إدارة التسويق والأنشطة التجارية",
        ],
    ),
    (
        7,
        "قطاع خدمات الدعم",
        "Support Services Sector",
        [
            "إدارة الاحتياجات",
            "إدارة المخازن",
            "إدارة الخدمات المعاونة",
        ],
    ),
    (
        8,
        "قطاع الشئون الإدارية",
        "Administrative Affairs Sector",
        [
            "إدارة الشئون الإدارية",
            "إدارة الموارد البشرية",
            "إدارة شئون الأفراد",
        ],
    ),
    (
        9,
        "قطاع الشئون المالية",
        "Financial Affairs Sector",
        [
            "إدارة الشئون المالية",
            "إدارة الحسابات والمراجعة",
            "إدارة الموازنة والتكاليف",
        ],
    ),
    (
        10,
        "قطاع السلامة والجودة",
        "Safety & Quality Sector",
        [
            "إدارة السلامة والصحة المهنية",
            "إدارة التفتيش والجودة",
        ],
    ),
]

MANAGING_DIRECTOR_GROUPING = (
    11,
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
            for dept_ar in dept_names:
                OrganizationalDepartment.objects.update_or_create(
                    sector=sector,
                    name_ar=dept_ar,
                    defaults={"is_active": True},
                )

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
        for dept_ar in md_depts:
            OrganizationalDepartment.objects.update_or_create(
                sector=md_group,
                name_ar=dept_ar,
                defaults={"is_active": True},
            )


class Migration(migrations.Migration):
    dependencies = [
        ("organization", "0011_alter_organizationaldepartment_name_ar_and_more"),
    ]

    operations = [
        migrations.RunPython(populate_official_org_departments, migrations.RunPython.noop),
    ]
