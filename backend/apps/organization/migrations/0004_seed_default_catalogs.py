"""Seed default Cairo Metro lines (official sectors & general departments are seeded in 0012/0014/0015; real job titles come from workforce import)."""
from django.db import migrations

DEFAULT_METRO_LINES = [
    ("الخط الأول", "Line 1"),
    ("الخط الثاني", "Line 2"),
    ("الخط الثالث", "Line 3"),
]


def seed_catalogs(apps, schema_editor):
    MetroLine = apps.get_model("organization", "MetroLine")

    if not MetroLine.objects.exists():
        for name_ar, name_en in DEFAULT_METRO_LINES:
            MetroLine.objects.get_or_create(name_ar=name_ar, defaults={"name_en": name_en})


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("organization", "0003_jobtitle_department"),
    ]

    operations = [
        migrations.RunPython(seed_catalogs, noop_reverse),
    ]
