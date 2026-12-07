"""Non-destructive transition step preserving existing users, job titles, and references.

Replaces the legacy destructive wipe with safe soft-deactivation of legacy un-scoped
departments (`sector_id IS NULL`). The approved 9 official sectors + Managing Director
grouping are idempotently populated in 0012_populate_official_org_departments.
"""
from __future__ import annotations

from django.db import migrations, transaction


def soft_deactivate_legacy_unscoped_departments(apps, schema_editor):
    OrganizationalDepartment = apps.get_model("organization", "OrganizationalDepartment")
    with transaction.atomic():
        OrganizationalDepartment.objects.filter(sector__isnull=True, is_active=True).update(
            is_active=False
        )


class Migration(migrations.Migration):
    dependencies = [
        ("organization", "0009_sector_jobtitle_is_active_and_more"),
        ("courses", "0015_courseaudiencesector"),
        ("identity", "0008_user_registration_type_alter_user_metro_line_and_more"),
    ]

    operations = [
        migrations.RunPython(
            soft_deactivate_legacy_unscoped_departments,
            migrations.RunPython.noop,
        ),
    ]
