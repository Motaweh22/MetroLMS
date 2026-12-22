"""Clean up unreferenced course media files, superseded version media, and empty folders under MEDIA_ROOT."""
from __future__ import annotations

from django.core.management.base import BaseCommand

from apps.courses.models import Course, PublishedCourseVersion
from apps.media.models import MediaAsset, MediaContentReference
from apps.media.services.media_service import purge_unreferenced_media_for_course
from infrastructure.storage import LocalMediaStorage


class Command(BaseCommand):
    help = "Purge unreferenced MediaAsset files, superseded published-version media, and empty folders under MEDIA_ROOT."

    def add_arguments(self, parser) -> None:
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Report what would be cleaned without deleting any records or files.",
        )

    def handle(self, *args, **options) -> None:
        dry_run = bool(options.get("dry_run"))
        storage = LocalMediaStorage()

        if dry_run:
            superseded_asset_ids: set[int] = set()
            for course_id in PublishedCourseVersion.objects.values_list("course_id", flat=True).distinct():
                latest_pub = (
                    PublishedCourseVersion.objects.filter(course_id=course_id)
                    .order_by("-version_number", "-id")
                    .only("id")
                    .first()
                )
                if latest_pub is not None:
                    superseded_asset_ids.update(
                        MediaContentReference.objects.filter(published_version__course_id=course_id)
                        .exclude(published_version_id=latest_pub.id)
                        .values_list("media_asset_id", flat=True)
                    )
            referenced_ids = set(MediaContentReference.objects.values_list("media_asset_id", flat=True))
            unreferenced_assets = list(MediaAsset.objects.exclude(id__in=referenced_ids))
            self.stdout.write(
                f"[dry-run] Unreferenced MediaAssets: {len(unreferenced_assets)}, "
                f"superseded published-version MediaAsset refs: {len(superseded_asset_ids)}"
            )
            return

        total_purged = 0
        total_bytes = 0

        # 1. Clean up every existing course (pruning superseded published-version media + orphaned uploads)
        for course_id in Course.objects.values_list("id", flat=True):
            cnt, freed = purge_unreferenced_media_for_course(
                course_id,
                prune_superseded_versions=True,
                storage=storage,
            )
            total_purged += cnt
            total_bytes += freed

        # 2. Clean up any remaining unreferenced MediaAsset rows (e.g. from already-deleted courses)
        for asset in list(MediaAsset.objects.all()):
            if MediaContentReference.objects.filter(media_asset_id=asset.id).exists():
                continue
            key = asset.storage_key
            sz = int(asset.size_bytes or 0)
            asset.delete()
            try:
                storage.delete_stored_file(key)
            except Exception:
                pass
            total_purged += 1
            total_bytes += sz

        # 3. Prune any empty course_* / chapter_* directories under MEDIA_ROOT/courses
        courses_root = storage.root / "courses"
        if courses_root.is_dir():
            for sub_dir in sorted(
                (p for p in courses_root.rglob("*") if p.is_dir()),
                key=lambda p: len(p.parts),
                reverse=True,
            ):
                storage.prune_empty_parents(sub_dir)

        freed_mb = round(total_bytes / (1024 * 1024), 2) if total_bytes > 0 else 0
        self.stdout.write(
            self.style.SUCCESS(
                f"[cleanup-orphaned-media] Purged {total_purged} unreferenced file(s), freed {freed_mb} MB."
            )
        )
