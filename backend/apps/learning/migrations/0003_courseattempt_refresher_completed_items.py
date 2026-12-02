# Generated manually for MetroLMS refresher extra item completion tracking
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("learning", "0002_remove_enrollmentsourcegrant_ck_enrollgrant_sourcetype_valid_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="courseattempt",
            name="refresher_completed_item_ids_json",
            field=models.JSONField(blank=True, default=list),
        ),
    ]
