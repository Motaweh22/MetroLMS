# Generated manually for MetroLMS refresher vs main course comment isolation
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("courses", "0012_course_comments_enabled"),
    ]

    operations = [
        migrations.AddField(
            model_name="coursecomment",
            name="is_refresher",
            field=models.BooleanField(db_default=False, default=False),
        ),
    ]
