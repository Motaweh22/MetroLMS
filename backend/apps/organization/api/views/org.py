"""Organization & HR API views."""
from __future__ import annotations

from django.db import IntegrityError, transaction
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.views import APIView

from apps.organization.api.serializers.org import (
    BilingualCatalogSerializer,
    CodedCatalogSerializer,
    DepartmentCatalogSerializer,
    DepartmentTrackSerializer,
    HistoricalServiceTrainingSerializer,
    JobTitleCatalogSerializer,
    SectorCatalogSerializer,
)
from apps.organization.models import (
    DepartmentTrack,
    HistoricalServiceTrainingRecord,
    JobTitle,
    LeadershipTitleCatalog,
    MaritalStatusCatalog,
    MetroLine,
    MilitaryServiceStatusCatalog,
    OrganizationalDepartment,
    Sector,
    UserJobTitle,
    UserOrganizationalDepartment,
)
from apps.organization.services.org_service import (
    OrganizationConflictError,
    OrganizationPermissionError,
    OrganizationValidationError,
    assign_user_department,
    assign_user_job_title,
    create_historical_training_record,
    delete_catalog_record,
    get_catalog_usage_map,
    get_configured_retirement_age,
    get_retirement_recalculation_job,
    inspect_catalog_dependencies,
    leadership_title_sort_key,
    link_department_job_title,
    resolve_catalog_dependencies,
    start_retirement_age_recalculation_job,
    update_retirement_age_and_recalculate,
    upsert_department_track,
)
from shared.api import error_response, success_response
from shared.permissions import evaluate_permission, get_visible_user_or_none, has_capability


def _serialize_dept_permission(code: str, name_ar: str, track: DepartmentTrack | None) -> dict:
    return {
        "departmentId": code,
        "departmentName": name_ar,
        "allowedTracks": list(track.allowed_tracks_json) if track else [],
        "updatedAt": track.updated_at.isoformat() if track and track.updated_at else "",
        "updatedBy": track.updated_by if track else "",
    }


def _real_tracks_from_courses() -> list[dict]:
    from apps.courses.models import Course

    return [
        {
            "id": f"TRK-{c.id}",
            "code": f"CRS-{c.id}",
            "nameAr": c.title,
            "nameEn": c.title,
            "descriptionAr": c.description or "",
        }
        for c in Course.objects.all().order_by("id")
    ]


class DepartmentTrackListView(APIView):
    """GET / POST /api/admin/department-tracks."""

    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated(), has_capability("permissions.view_matrix")()]
        return [IsAuthenticated(), has_capability("permissions.configure_departments")()]

    def get(self, request: Request):
        tracks = list(DepartmentTrack.objects.all().order_by("department_code"))
        track_by_code = {t.department_code: t for t in tracks}

        org_depts = list(OrganizationalDepartment.objects.select_related("sector").all().order_by("id"))
        sectors = list(Sector.objects.all().order_by("sort_order", "id"))
        canonical_departments: list[dict] = []
        departments_dto: list[dict] = []
        sectors_dto: list[dict] = []
        seen_codes: set[str] = set()

        for sec in sectors:
            sec_code = f"SECTOR-{sec.id}"
            seen_codes.add(sec_code)
            sec_track = track_by_code.get(sec_code)
            sec_dto = _serialize_dept_permission(sec_code, sec.name_ar, sec_track)
            sec_dto["isOfficialSector"] = bool(sec.is_official_sector)
            sec_dto["isActive"] = bool(sec.is_active)
            sec_dto["scopeType"] = "sector"
            sectors_dto.append(sec_dto)

        for dept in org_depts:
            code = f"DEPT-{dept.id}"
            seen_codes.add(code)
            dept_track = track_by_code.get(code)
            sec_track = track_by_code.get(f"SECTOR-{dept.sector_id}") if dept.sector_id else None
            effective_tracks = (
                list(dept_track.allowed_tracks_json)
                if dept_track is not None
                else (list(sec_track.allowed_tracks_json) if sec_track is not None else [])
            )
            canonical_departments.append(
                {
                    "id": code,
                    "nameAr": dept.name_ar,
                    "nameEn": dept.name_en or dept.name_ar,
                    "sectorId": dept.sector_id,
                    "sectorNameAr": dept.sector.name_ar if dept.sector else None,
                    "isActive": bool(dept.is_active),
                }
            )
            dept_dto = _serialize_dept_permission(code, dept.name_ar, dept_track)
            dept_dto["sectorId"] = dept.sector_id
            dept_dto["sectorNameAr"] = dept.sector.name_ar if dept.sector else None
            dept_dto["effectiveTracks"] = effective_tracks
            dept_dto["inheritedFromSector"] = dept_track is None and sec_track is not None
            dept_dto["isActive"] = bool(dept.is_active)
            dept_dto["scopeType"] = "department"
            departments_dto.append(dept_dto)

        for code, trk in track_by_code.items():
            if code not in seen_codes:
                seen_codes.add(code)
                canonical_departments.append({"id": code, "nameAr": code, "nameEn": code})
                departments_dto.append(_serialize_dept_permission(code, code, trk))

        return success_response(
            {
                "departmentTracks": DepartmentTrackSerializer(tracks, many=True).data,
                "sectors": sectors_dto,
                "departments": departments_dto,
                "canonicalDepartments": canonical_departments,
                "tracks": _real_tracks_from_courses(),
            }
        )

    def post(self, request: Request):
        serializer = DepartmentTrackSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        track = upsert_department_track(
            department_code=serializer.validated_data["department_code"],
            allowed_tracks=serializer.validated_data["allowed_tracks_json"],
            actor_id=str(request.user.id),
        )
        return success_response(
            {"departmentTrack": DepartmentTrackSerializer(track).data},
            status_code=status.HTTP_201_CREATED,
        )


class DepartmentTrackDetailView(APIView):
    """GET / PUT / PATCH /api/admin/department-tracks/<department_code>."""

    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated(), has_capability("permissions.view_matrix")()]
        return [IsAuthenticated(), has_capability("permissions.configure_departments")()]

    def get(self, request: Request, department_code: str):
        track = DepartmentTrack.objects.filter(department_code=department_code).first()
        if track is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        return success_response({"departmentTrack": DepartmentTrackSerializer(track).data})

    def put(self, request: Request, department_code: str):
        return self._upsert(request, department_code)

    def patch(self, request: Request, department_code: str):
        return self._upsert(request, department_code)

    def _upsert(self, request: Request, department_code: str):
        allowed_tracks = request.data.get("allowedTracks", [])
        if not isinstance(allowed_tracks, list):
            return error_response("VALIDATION_ERROR", "يرجى إرسال قائمة صالحة للمسارات.", status.HTTP_400_BAD_REQUEST)
        track = upsert_department_track(
            department_code=department_code,
            allowed_tracks=[str(x) for x in allowed_tracks],
            actor_id=str(request.user.id),
        )
        dept_name = department_code
        if department_code.startswith("DEPT-") and department_code[5:].isdigit():
            org = OrganizationalDepartment.objects.filter(pk=int(department_code[5:])).first()
            if org is not None:
                dept_name = org.name_ar
        elif department_code.startswith("SECTOR-") and department_code[7:].isdigit():
            sec = Sector.objects.filter(pk=int(department_code[7:])).first()
            if sec is not None:
                dept_name = sec.name_ar
        return success_response(
            {
                "departmentTrack": DepartmentTrackSerializer(track).data,
                "success": True,
                "messageAr": "تم تحديث مسارات الإدارة بنجاح.",
                "department": _serialize_dept_permission(department_code, dept_name, track),
            }
        )


class _BaseCatalogListView(APIView):
    model = None
    serializer_class = BilingualCatalogSerializer
    key_name = "items"
    catalog_slug: str | None = None

    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated()]
        return [IsAuthenticated(), has_capability("permissions.configure_departments")()]

    def _serialize_with_usage(self, request: Request, qs) -> list[dict]:
        rows = list(qs)
        serialized = self.serializer_class(rows, many=True).data
        if self.catalog_slug and evaluate_permission(request.user, "permissions.configure_departments").granted:
            usage_map = get_catalog_usage_map(self.catalog_slug, [r.id for r in rows], actor=request.user)
            for item_dict in serialized:
                iid = item_dict.get("id")
                if isinstance(iid, int) and iid in usage_map:
                    item_dict["usageSummary"] = usage_map[iid]
        return serialized

    def get(self, request: Request):
        qs = self.model.objects.all().order_by("id")
        if str(request.query_params.get("activeOnly", "")).lower() in {"1", "true", "yes"} and hasattr(
            self.model, "is_active"
        ):
            qs = qs.filter(is_active=True)
        return success_response({self.key_name: self._serialize_with_usage(request, qs)})

    def post(self, request: Request):
        serializer = self.serializer_class(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                obj = self.model.objects.create(**serializer.validated_data)
                if isinstance(obj, JobTitle) and obj.department is not None:
                    link_department_job_title(obj.department, obj)
        except IntegrityError:
            return error_response(
                "CONFLICT",
                "تعارض في معالجة الطلب. قد تكون العملية مسجلة بالفعل.",
                status.HTTP_409_CONFLICT,
            )
        return success_response({self.key_name[:-1]: self.serializer_class(obj).data}, status_code=status.HTTP_201_CREATED)


class _BaseCatalogDetailView(APIView):
    model = None
    serializer_class = BilingualCatalogSerializer

    def get_permissions(self):
        return [IsAuthenticated(), has_capability("permissions.configure_departments")()]

    def _update(self, request: Request, item_id: int, partial: bool):
        obj = self.model.objects.filter(pk=item_id).first()
        if obj is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        serializer = self.serializer_class(data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        for attr, val in serializer.validated_data.items():
            setattr(obj, attr, val)
        try:
            with transaction.atomic():
                obj.save()
                if isinstance(obj, JobTitle) and obj.department is not None:
                    link_department_job_title(obj.department, obj)
        except IntegrityError:
            return error_response(
                "CONFLICT",
                "تعارض في معالجة الطلب. قد يكون الاسم مسجلاً بالفعل.",
                status.HTTP_409_CONFLICT,
            )
        return success_response({"item": self.serializer_class(obj).data})

    def put(self, request: Request, item_id: int):
        return self._update(request, item_id, partial=False)

    def patch(self, request: Request, item_id: int):
        return self._update(request, item_id, partial=True)

    def delete(self, request: Request, item_id: int):
        obj = self.model.objects.filter(pk=item_id).first()
        if obj is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            delete_catalog_record(obj)
        except OrganizationConflictError as exc:
            return error_response("CATALOG_IN_USE", str(exc), status.HTTP_409_CONFLICT)
        return success_response({"deleted": True, "id": item_id})


class SectorListView(_BaseCatalogListView):
    model = Sector
    serializer_class = SectorCatalogSerializer
    key_name = "sectors"
    catalog_slug = "sectors"

    def get(self, request: Request):
        qs = self.model.objects.all().order_by("sort_order", "id")
        if str(request.query_params.get("activeOnly", "")).lower() in {"1", "true", "yes"}:
            qs = qs.filter(is_active=True)
        if str(request.query_params.get("officialOnly", "")).lower() in {"1", "true", "yes"}:
            qs = qs.filter(is_official_sector=True)
        return success_response({self.key_name: self._serialize_with_usage(request, qs)})


class SectorDetailView(_BaseCatalogDetailView):
    model = Sector
    serializer_class = SectorCatalogSerializer


class DepartmentListView(_BaseCatalogListView):
    model = OrganizationalDepartment
    serializer_class = DepartmentCatalogSerializer
    key_name = "departments"
    catalog_slug = "departments"

    def get(self, request: Request):
        qs = self.model.objects.select_related("sector").all().order_by("id")
        sector_id = request.query_params.get("sectorId")
        if sector_id and str(sector_id).isdigit():
            qs = qs.filter(sector_id=int(sector_id))
        if str(request.query_params.get("activeOnly", "")).lower() in {"1", "true", "yes"}:
            qs = qs.filter(is_active=True)
        return success_response({self.key_name: self._serialize_with_usage(request, qs)})

    def post(self, request: Request):
        serializer = self.serializer_class(data=request.data)
        serializer.is_valid(raise_exception=True)
        sector_id = serializer.validated_data.get("sector_id")
        if sector_id is None or not Sector.objects.filter(pk=sector_id).exists():
            return error_response(
                "VALIDATION_ERROR",
                "يجب اختيار القطاع أو المجموعة التنظيمية التابعة للإدارة.",
                status.HTTP_400_BAD_REQUEST,
            )
        try:
            with transaction.atomic():
                obj = self.model.objects.create(**serializer.validated_data)
                obj = self.model.objects.select_related("sector").get(pk=obj.pk)
        except IntegrityError:
            return error_response(
                "CONFLICT",
                "تعارض في معالجة الطلب. قد تكون الإدارة مسجلة بالفعل.",
                status.HTTP_409_CONFLICT,
            )
        return success_response({"department": self.serializer_class(obj).data}, status_code=status.HTTP_201_CREATED)


class DepartmentDetailView(_BaseCatalogDetailView):
    model = OrganizationalDepartment
    serializer_class = DepartmentCatalogSerializer

    def _update(self, request: Request, item_id: int, partial: bool):
        obj = self.model.objects.select_related("sector").filter(pk=item_id).first()
        if obj is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        serializer = self.serializer_class(data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        if "sector_id" in serializer.validated_data:
            new_sec_id = serializer.validated_data.get("sector_id")
            if new_sec_id is None or not Sector.objects.filter(pk=new_sec_id).exists():
                return error_response(
                    "VALIDATION_ERROR",
                    "القطاع المحدد غير موجود.",
                    status.HTTP_400_BAD_REQUEST,
                )
        old_sector_id = obj.sector_id
        for attr, val in serializer.validated_data.items():
            setattr(obj, attr, val)
        try:
            with transaction.atomic():
                obj.save()
                obj.refresh_from_db()
                if old_sector_id != obj.sector_id:
                    from apps.learning.services.learning_service import reconcile_user_enrollments_on_org_change

                    affected_user_ids = list(
                        UserOrganizationalDepartment.objects.filter(department=obj).values_list("user_id", flat=True)
                    )
                    if affected_user_ids:
                        from apps.identity.models import User as IdentityUser

                        for u in IdentityUser.objects.filter(pk__in=affected_user_ids):
                            reconcile_user_enrollments_on_org_change(actor=request.user, user=u)
        except IntegrityError:
            return error_response(
                "CONFLICT",
                "تعارض في معالجة الطلب. قد يكون الاسم مسجلاً بالفعل.",
                status.HTTP_409_CONFLICT,
            )
        obj = self.model.objects.select_related("sector").get(pk=obj.pk)
        return success_response({"item": self.serializer_class(obj).data})


class JobTitleListView(_BaseCatalogListView):
    model = JobTitle
    serializer_class = JobTitleCatalogSerializer
    key_name = "jobTitles"
    catalog_slug = "job-titles"

    def get(self, request: Request):
        qs = self.model.objects.select_related("department", "department__sector").all().order_by("id")
        dept_id = request.query_params.get("departmentId")
        if dept_id and str(dept_id).isdigit():
            from django.db.models import Q

            qs = qs.filter(Q(department_id=int(dept_id)) | Q(department__isnull=True))
        elif dept_id == "global":
            qs = qs.filter(department__isnull=True)
        if str(request.query_params.get("activeOnly", "")).lower() in {"1", "true", "yes"}:
            qs = qs.filter(is_active=True)
        return success_response({self.key_name: self._serialize_with_usage(request, qs)})


class JobTitleDetailView(_BaseCatalogDetailView):
    model = JobTitle
    serializer_class = JobTitleCatalogSerializer


class MetroLineListView(_BaseCatalogListView):
    model = MetroLine
    key_name = "metroLines"
    catalog_slug = "metro-lines"


class MetroLineDetailView(_BaseCatalogDetailView):
    model = MetroLine


class LeadershipTitleListView(_BaseCatalogListView):
    model = LeadershipTitleCatalog
    key_name = "leadershipTitles"
    catalog_slug = "leadership-titles"

    def get(self, request: Request):
        qs = self.model.objects.all().order_by("id")
        if str(request.query_params.get("activeOnly", "")).lower() in {"1", "true", "yes"}:
            qs = qs.filter(is_active=True)
        ordered = sorted(qs, key=lambda row: leadership_title_sort_key(row.name_ar, row.id))
        return success_response({self.key_name: self._serialize_with_usage(request, ordered)})


class LeadershipTitleDetailView(_BaseCatalogDetailView):
    model = LeadershipTitleCatalog

    def _update(self, request: Request, item_id: int, partial: bool):
        obj = LeadershipTitleCatalog.objects.filter(pk=item_id).first()
        if obj is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        serializer = self.serializer_class(data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        old_name = obj.name_ar
        new_name = serializer.validated_data.get("name_ar", old_name)
        try:
            with transaction.atomic():
                for attr, val in serializer.validated_data.items():
                    setattr(obj, attr, val)
                obj.save()
                if new_name != old_name:
                    from apps.courses.models import CourseAudienceLeadership
                    from apps.identity.models import User

                    User.objects.filter(leadership_title=old_name).update(leadership_title=new_name)
                    CourseAudienceLeadership.objects.filter(leadership_title=old_name).update(
                        leadership_title=new_name
                    )
        except IntegrityError:
            return error_response(
                "CONFLICT",
                "تعارض في معالجة الطلب. قد يكون الاسم مسجلاً بالفعل.",
                status.HTTP_409_CONFLICT,
            )
        return success_response({"item": self.serializer_class(obj).data})

    def delete(self, request: Request, item_id: int):
        obj = LeadershipTitleCatalog.objects.filter(pk=item_id).first()
        if obj is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        from apps.courses.models import CourseAudienceLeadership
        from apps.identity.models import User

        if (
            User.objects.filter(leadership_title=obj.name_ar).exists()
            or CourseAudienceLeadership.objects.filter(leadership_title=obj.name_ar).exists()
        ):
            return error_response(
                "CATALOG_IN_USE",
                "لا يمكن حذف هذه الصفة القيادية لارتباطها بمستخدمين أو مقررات قائمة.",
                status.HTTP_409_CONFLICT,
            )
        obj.delete()
        return success_response({"deleted": True, "id": item_id})


class MaritalStatusListView(_BaseCatalogListView):
    model = MaritalStatusCatalog
    serializer_class = CodedCatalogSerializer
    key_name = "maritalStatuses"


class MilitaryStatusListView(_BaseCatalogListView):
    model = MilitaryServiceStatusCatalog
    serializer_class = CodedCatalogSerializer
    key_name = "militaryStatuses"


class UserOrganizationAssignmentView(APIView):
    """GET / POST /api/admin/users/<user_id>/organization."""

    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated(), has_capability("users.view_directory")()]
        return [IsAuthenticated(), has_capability("permissions.configure_departments")()]

    def get(self, request: Request, user_id: int):
        target = get_visible_user_or_none(request.user, user_id)
        if target is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        dept_ids = list(
            UserOrganizationalDepartment.objects.filter(user=target).values_list("department_id", flat=True)
        )
        job_links = list(
            UserJobTitle.objects.filter(user=target).values("department_id", "job_title_id")
        )
        return success_response({"userId": target.id, "departmentIds": dept_ids, "jobTitles": job_links})

    def post(self, request: Request, user_id: int):
        target = get_visible_user_or_none(request.user, user_id)
        if target is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        raw_dept_id = request.data.get("departmentId")
        raw_job_id = request.data.get("jobTitleId")
        dept_id = int(raw_dept_id) if raw_dept_id is not None and str(raw_dept_id).isdigit() else None
        job_title_id = int(raw_job_id) if raw_job_id is not None and str(raw_job_id).isdigit() else None
        dept = OrganizationalDepartment.objects.filter(pk=dept_id).first() if dept_id is not None else None
        if dept is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        if raw_job_id is None:
            assign_user_department(target, dept)
            return success_response({"assignedDepartmentId": dept.id}, status_code=status.HTTP_201_CREATED)

        job = JobTitle.objects.filter(pk=job_title_id).first() if job_title_id is not None else None
        if job is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        try:
            assign_user_job_title(target, dept, job)
        except OrganizationConflictError as exc:
            return error_response("DEPARTMENT_SCOPE_VIOLATION", str(exc), status.HTTP_409_CONFLICT)
        return success_response({"assignedDepartmentId": dept.id, "assignedJobTitleId": job.id}, status_code=status.HTTP_201_CREATED)


class UserHistoricalTrainingView(APIView):
    """GET / POST /api/admin/users/<user_id>/historical-training."""

    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated(), has_capability("users.view_transcript")()]
        return [IsAuthenticated(), has_capability("users.create")()]

    def get(self, request: Request, user_id: int):
        target = get_visible_user_or_none(request.user, user_id)
        if target is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        records = HistoricalServiceTrainingRecord.objects.filter(user=target).order_by("id")
        return success_response({"records": HistoricalServiceTrainingSerializer(records, many=True).data})

    def post(self, request: Request, user_id: int):
        target = get_visible_user_or_none(request.user, user_id)
        if target is None:
            return error_response("RESOURCE_NOT_FOUND", "المورد المطلوب غير موجود أو تم نقله.", status.HTTP_404_NOT_FOUND)
        serializer = HistoricalServiceTrainingSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        record = create_historical_training_record(
            user=target,
            course_name=serializer.validated_data["course_name"],
            providing_organization=serializer.validated_data["providing_organization"],
            completion_date=serializer.validated_data.get("completion_date"),
            certificate_info_or_notes=serializer.validated_data.get("certificate_info_or_notes"),
        )
        return success_response(
            {"record": HistoricalServiceTrainingSerializer(record).data},
            status_code=status.HTTP_201_CREATED,
        )


class CatalogDependenciesView(APIView):
    """GET /api/admin/organization/<catalog>/<item_id>/dependencies."""

    def get_permissions(self):
        return [IsAuthenticated(), has_capability("permissions.configure_departments")()]

    def get(self, request: Request, catalog: str, item_id: int):
        data = inspect_catalog_dependencies(catalog, item_id, actor=request.user)
        if data is None:
            return error_response(
                "RESOURCE_NOT_FOUND",
                "المورد المطلوب غير موجود أو تم نقله.",
                status.HTTP_404_NOT_FOUND,
            )
        return success_response(data)


class CatalogResolveDependenciesView(APIView):
    """POST /api/admin/organization/<catalog>/<item_id>/resolve-dependencies."""

    def get_permissions(self):
        return [IsAuthenticated(), has_capability("permissions.configure_departments")()]

    def post(self, request: Request, catalog: str, item_id: int):
        payload = request.data if isinstance(request.data, dict) else {}
        try:
            result = resolve_catalog_dependencies(catalog, item_id, actor=request.user, payload=payload)
        except OrganizationValidationError as exc:
            return error_response("VALIDATION_ERROR", str(exc), status.HTTP_400_BAD_REQUEST)
        except OrganizationPermissionError as exc:
            return error_response("PERMISSION_DENIED", str(exc), status.HTTP_403_FORBIDDEN)
        except OrganizationConflictError as exc:
            return error_response("CATALOG_IN_USE", str(exc), status.HTTP_409_CONFLICT)
        if result is None:
            return error_response(
                "RESOURCE_NOT_FOUND",
                "المورد المطلوب غير موجود أو تم نقله.",
                status.HTTP_404_NOT_FOUND,
            )
        return success_response(result)


class RetirementSettingsView(APIView):
    """GET / PUT /api/admin/organization/retirement-settings."""

    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated()]
        return [IsAuthenticated(), has_capability("permissions.configure_departments")()]

    def get(self, request: Request):
        from apps.identity.models import User
        from apps.organization.models import OrganizationPolicySettings

        age = get_configured_retirement_age()
        row = OrganizationPolicySettings.objects.filter(pk=1).first()
        return success_response(
            {
                "retirementAge": age,
                "totalUsersCount": User.objects.count(),
                "updatedAt": row.updated_at.isoformat() if row and row.updated_at else None,
            }
        )

    def put(self, request: Request):
        raw_age = request.data.get("retirementAge")
        try:
            retirement_age = int(raw_age)
        except (TypeError, ValueError):
            return error_response(
                "VALIDATION_ERROR",
                "يرجى إدخال سن تقاعد صحيح (رقم صحيح بين 50 و 75 سنة).",
                status.HTTP_400_BAD_REQUEST,
            )
        try:
            if bool(request.data.get("async")):
                job = start_retirement_age_recalculation_job(
                    retirement_age=retirement_age,
                    actor=request.user,
                )
                return success_response(job, status.HTTP_202_ACCEPTED)
            result = update_retirement_age_and_recalculate(
                retirement_age=retirement_age,
                actor=request.user,
            )
        except OrganizationValidationError as exc:
            return error_response("VALIDATION_ERROR", str(exc), status.HTTP_400_BAD_REQUEST)
        return success_response(result)


class RetirementSettingsProgressView(APIView):
    """GET /api/admin/organization/retirement-settings/progress?jobId=..."""

    permission_classes = [IsAuthenticated, has_capability("permissions.configure_departments")]

    def get(self, request: Request):
        job_id = str(request.query_params.get("jobId") or "").strip()
        if not job_id:
            return error_response("VALIDATION_ERROR", "معرّف المهمة مطلوب.", status.HTTP_400_BAD_REQUEST)
        job = get_retirement_recalculation_job(job_id)
        if job is None:
            return error_response("NOT_FOUND", "المهمة غير موجودة أو انتهت.", status.HTTP_404_NOT_FOUND)
        return success_response(job)


