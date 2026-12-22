"""Serializers for MetroLMS identity authentication endpoints."""
from __future__ import annotations

from rest_framework import serializers

from apps.identity.models import User
from shared.validators import normalize_phone_e164, validate_egypt_phone_e164


class LoginSerializer(serializers.Serializer):
    """Validates phone_e164 + password login payload."""

    phone_e164 = serializers.CharField(max_length=16, required=True, allow_blank=False)
    password = serializers.CharField(write_only=True, required=True, allow_blank=False, trim_whitespace=False)

    def validate_phone_e164(self, value: str) -> str:
        normalized = normalize_phone_e164(value).replace(" ", "").replace("-", "")
        if normalized.startswith("01") and len(normalized) == 11 and normalized.isdigit():
            normalized = f"+2{normalized}"
        elif normalized.startswith("201") and len(normalized) == 12 and normalized.isdigit():
            normalized = f"+{normalized}"
        try:
            validate_egypt_phone_e164(normalized)
        except Exception as exc:
            raise serializers.ValidationError("يرجى إدخال رقم هاتف مصري صحيح بصيغة +201XXXXXXXXX.") from exc
        return normalized


class AuthenticatedUserSerializer(serializers.ModelSerializer):
    """Read-only DTO for the authenticated User (never exposes password_hash)."""

    id = serializers.CharField(read_only=True)
    phoneE164 = serializers.CharField(source="phone_e164", read_only=True)
    role = serializers.CharField(source="role_id", read_only=True)
    fullName = serializers.CharField(source="full_name", read_only=True)
    nameEn = serializers.CharField(source="full_name_en", read_only=True, allow_null=True)
    employeeNumber = serializers.CharField(source="employee_number", read_only=True, allow_null=True)
    metroLineId = serializers.IntegerField(source="metro_line_id", read_only=True)
    leadershipTitle = serializers.CharField(source="leadership_title", read_only=True, allow_null=True)
    department = serializers.SerializerMethodField()
    jobTitle = serializers.SerializerMethodField()
    sector = serializers.SerializerMethodField()

    def _get_org_tuple(self, obj: User) -> tuple[str, str, str]:
        cache_attr = "_auth_serializer_org_cache"
        cached = getattr(obj, cache_attr, None)
        if cached is not None:
            return cached
        from apps.organization.models import UserJobTitle, UserOrganizationalDepartment

        job_link = (
            UserJobTitle.objects.filter(user=obj)
            .select_related("job_title", "department", "department__sector")
            .order_by("id")
            .first()
        )
        dept_obj = job_link.department if job_link and job_link.department else None
        if dept_obj is None:
            dept_link = (
                UserOrganizationalDepartment.objects.filter(user=obj)
                .select_related("department", "department__sector")
                .order_by("id")
                .first()
            )
            dept_obj = dept_link.department if dept_link and dept_link.department else None
        is_external = getattr(obj, "registration_type", "internal_employee") == "external_training"
        sector_name = (
            "متدرب خارجي"
            if is_external
            else (dept_obj.sector.name_ar if dept_obj and dept_obj.sector else "")
        )
        dept_name = "" if is_external else (dept_obj.name_ar if dept_obj else "")
        job_name = "" if is_external else (job_link.job_title.name_ar if job_link and job_link.job_title else "")
        result = (dept_name, job_name, sector_name)
        setattr(obj, cache_attr, result)
        return result

    def get_department(self, obj: User) -> str:
        return self._get_org_tuple(obj)[0]

    def get_jobTitle(self, obj: User) -> str:
        return self._get_org_tuple(obj)[1]

    def get_sector(self, obj: User) -> str:
        return self._get_org_tuple(obj)[2]

    class Meta:
        model = User
        fields = [
            "id",
            "phoneE164",
            "role",
            "status",
            "fullName",
            "nameEn",
            "email",
            "employeeNumber",
            "metroLineId",
            "leadershipTitle",
            "department",
            "jobTitle",
            "sector",
        ]

