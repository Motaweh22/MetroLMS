"""Seed canonical 6 RolePolicy rows so fresh production databases can create & import users cleanly."""
from django.db import migrations
from django.utils import timezone


def seed_default_role_policies(apps, schema_editor):
    from shared.permissions import ROLE_DEFAULT_CAPABILITIES

    RolePolicy = apps.get_model("identity", "RolePolicy")
    now = timezone.now()
    for role_key, caps in ROLE_DEFAULT_CAPABILITIES.items():
        RolePolicy.objects.get_or_create(
            role_key=role_key,
            defaults={
                "default_capabilities_json": sorted(caps),
                "updated_at": now,
                "updated_by": "migration_0015",
            },
        )


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("identity", "0014_user_role_id_index"),
    ]

    operations = [
        migrations.RunPython(seed_default_role_policies, noop_reverse),
    ]
