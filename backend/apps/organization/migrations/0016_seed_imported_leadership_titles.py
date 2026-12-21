"""Seed imported Cairo Metro leadership titles into LeadershipTitleCatalog and backfill from existing users."""
from django.db import migrations

IMPORTED_LEADERSHIP_TITLES = [
    ("العضو المنتدب / رئيس مجلس الادارة", "Managing Director / Chairman"),
    ("رئيس قطاع / مساعد رئيس الشركة", "Sector Head / Assistant Company Chairman"),
    ("مدير عام تنفيذي", "Executive General Manager"),
    ("مدير عام", "General Manager"),
    ("مدير إدارة / منسق ممتاز", "Department Manager / Senior Coordinator"),
    ("رئيس قسم / منسق", "Section Head / Coordinator"),
    ("مشرف / رئيس وردية", "Supervisor / Shift Lead"),
]


def seed_imported_leadership_titles(apps, schema_editor):
    LeadershipTitleCatalog = apps.get_model("organization", "LeadershipTitleCatalog")
    User = apps.get_model("identity", "User")
    CourseAudienceLeadership = apps.get_model("courses", "CourseAudienceLeadership")

    for name_ar, name_en in IMPORTED_LEADERSHIP_TITLES:
        obj, created = LeadershipTitleCatalog.objects.get_or_create(
            name_ar=name_ar,
            defaults={"name_en": name_en, "is_active": True},
        )
        if not created and not obj.is_active:
            obj.is_active = True
            obj.save(update_fields=["is_active"])

    # Backfill any other leadership titles already present on User or CourseAudienceLeadership records
    existing_user_titles = (
        User.objects.exclude(leadership_title__isnull=True)
        .exclude(leadership_title="")
        .values_list("leadership_title", flat=True)
        .distinct()
    )
    for raw_title in existing_user_titles:
        clean = (raw_title or "").strip()
        if clean:
            LeadershipTitleCatalog.objects.get_or_create(
                name_ar=clean,
                defaults={"is_active": True},
            )

    for raw_title in CourseAudienceLeadership.objects.values_list("leadership_title", flat=True).distinct():
        clean = (raw_title or "").strip()
        if clean:
            LeadershipTitleCatalog.objects.get_or_create(
                name_ar=clean,
                defaults={"is_active": True},
            )


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("organization", "0015_merge_operations_sectors"),
    ]

    operations = [
        migrations.RunPython(seed_imported_leadership_titles, noop_reverse),
    ]
