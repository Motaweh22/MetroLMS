from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("identity", "0013_user_age"),
    ]

    operations = [
        migrations.AddIndex(
            model_name="user",
            index=models.Index(fields=["role", "id"], name="ix_identity_user_role_id"),
        ),
    ]
