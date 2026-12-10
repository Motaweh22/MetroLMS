from django.db import migrations, models
from django.utils import timezone


def backfill_user_ages(apps, schema_editor):
    User = apps.get_model("identity", "User")
    today = timezone.localdate()
    batch = []
    for u in User.objects.exclude(date_of_birth__isnull=True).only("id", "date_of_birth", "age"):
        dob = u.date_of_birth
        u.age = today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))
        batch.append(u)
        if len(batch) >= 500:
            User.objects.bulk_update(batch, ["age"], batch_size=500)
            batch.clear()
    if batch:
        User.objects.bulk_update(batch, ["age"], batch_size=500)


class Migration(migrations.Migration):

    dependencies = [
        ("identity", "0012_user_is_temporary"),
    ]

    operations = [
        migrations.AddField(
            model_name="user",
            name="age",
            field=models.PositiveSmallIntegerField(blank=True, null=True),
        ),
        migrations.RunPython(backfill_user_ages, migrations.RunPython.noop),
    ]
