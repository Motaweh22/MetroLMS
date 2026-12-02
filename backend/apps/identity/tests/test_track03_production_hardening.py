"""Track 3 verification tests: Production hardening, CSP, logging redaction, and Developer auth boundary."""
from __future__ import annotations

import datetime
import json
import logging
import os
import subprocess
import sys
from pathlib import Path

from django.contrib.auth import get_user_model
from django.http import HttpResponse
from django.test import RequestFactory, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.identity.models import RolePolicy
from apps.organization.models import MaritalStatusCatalog, MetroLine, MilitaryServiceStatusCatalog
from shared.logging_filters import SensitiveDataRedactingFilter
from shared.middleware.security import ContentSecurityPolicyMiddleware
from shared.permissions import ROLE_DEFAULT_CAPABILITIES

User = get_user_model()
BACKEND_DIR = Path(__file__).resolve().parents[3]


class Track03ProductionHardeningTests(TestCase):
    """Verify BUG-017 production settings, headers, logging, and Developer role boundary."""

    def _run_production_settings_probe(self, env_overrides: dict[str, str], code: str) -> subprocess.CompletedProcess[str]:
        env = os.environ.copy()
        for key in (
            "DJANGO_SETTINGS_MODULE",
            "DJANGO_SECRET_KEY",
            "DJANGO_DEBUG",
            "DJANGO_ALLOWED_HOSTS",
            "SESSION_COOKIE_SECURE",
            "CSRF_COOKIE_SECURE",
            "SECURE_HSTS_SECONDS",
            "DB_NAME",
            "DB_HOST",
        ):
            env.pop(key, None)
        env.update(env_overrides)
        return subprocess.run(
            [sys.executable, "-c", code],
            cwd=str(BACKEND_DIR),
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
        )

    def test_production_settings_fails_fast_on_placeholder_secret_key(self):
        proc = self._run_production_settings_probe(
            {
                "DJANGO_SETTINGS_MODULE": "config.settings.production",
                "DJANGO_SECRET_KEY": "dev-insecure-placeholder-key",
                "DJANGO_ALLOWED_HOSTS": "lms.cairo-metro.gov.eg",
                "DB_NAME": "MetroLMS",
                "DB_HOST": "localhost",
            },
            "import config.settings.production",
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("ImproperlyConfigured", proc.stderr)
        self.assertIn("DJANGO_SECRET_KEY", proc.stderr)

    def test_production_settings_fails_fast_on_wildcard_allowed_hosts(self):
        proc = self._run_production_settings_probe(
            {
                "DJANGO_SETTINGS_MODULE": "config.settings.production",
                "DJANGO_SECRET_KEY": "a" * 48,
                "DJANGO_ALLOWED_HOSTS": "*",
                "DB_NAME": "MetroLMS",
                "DB_HOST": "localhost",
            },
            "import config.settings.production",
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("ImproperlyConfigured", proc.stderr)
        self.assertIn("DJANGO_ALLOWED_HOSTS", proc.stderr)

    def test_production_settings_loads_hardened_https_defaults_when_properly_configured(self):
        probe_code = (
            "import json, config.settings.production as p; "
            "print(json.dumps({"
            "'debug': p.DEBUG, "
            "'session_httponly': p.SESSION_COOKIE_HTTPONLY, "
            "'session_secure': p.SESSION_COOKIE_SECURE, "
            "'csrf_secure': p.CSRF_COOKIE_SECURE, "
            "'hsts': p.SECURE_HSTS_SECONDS, "
            "'nosniff': p.SECURE_CONTENT_TYPE_NOSNIFF, "
            "'x_frame': p.X_FRAME_OPTIONS, "
            "'has_whitenoise': 'whitenoise.middleware.WhiteNoiseMiddleware' in p.MIDDLEWARE, "
            "'has_csp': 'shared.middleware.security.ContentSecurityPolicyMiddleware' in p.MIDDLEWARE, "
            "'csp': p.METROLMS_CSP_POLICY, "
            "'has_logging': isinstance(p.LOGGING, dict) and 'redact_secrets' in p.LOGGING.get('filters', {})"
            "}))"
        )
        proc = self._run_production_settings_probe(
            {
                "DJANGO_SETTINGS_MODULE": "config.settings.production",
                "DJANGO_SECRET_KEY": "MetroLMS-Prod-Test-Key-9f8e7d6c5b4a3210987654321",
                "DJANGO_DEBUG": "True",  # Must be ignored and forced False in production.py
                "DJANGO_ALLOWED_HOSTS": "lms.cairo-metro.gov.eg,127.0.0.1",
                "SESSION_COOKIE_SECURE": "True",
                "CSRF_COOKIE_SECURE": "True",
                "DB_NAME": "MetroLMS",
                "DB_HOST": "localhost",
            },
            probe_code,
        )
        self.assertEqual(proc.returncode, 0, msg=f"stderr={proc.stderr}")

        data = json.loads(proc.stdout.strip().splitlines()[-1])
        self.assertFalse(data["debug"])
        self.assertTrue(data["session_httponly"])
        self.assertTrue(data["session_secure"])
        self.assertTrue(data["csrf_secure"])
        self.assertEqual(data["hsts"], 3600)
        self.assertTrue(data["nosniff"])
        self.assertEqual(data["x_frame"], "SAMEORIGIN")
        self.assertTrue(data["has_whitenoise"])
        self.assertTrue(data["has_csp"])
        self.assertIn("default-src 'self'", data["csp"])
        self.assertNotIn("unsafe-eval", data["csp"])
        self.assertTrue(data["has_logging"])

    def test_csp_middleware_sets_enforced_and_report_only_headers(self):
        factory = RequestFactory()
        request = factory.get("/api/auth/me")
        middleware = ContentSecurityPolicyMiddleware(lambda _req: HttpResponse("ok"))

        with override_settings(
            METROLMS_CSP_POLICY="default-src 'self'; object-src 'none'",
            METROLMS_CSP_REPORT_ONLY=False,
        ):
            resp = middleware(request)
            self.assertEqual(resp["Content-Security-Policy"], "default-src 'self'; object-src 'none'")
            self.assertNotIn("Content-Security-Policy-Report-Only", resp)

        with override_settings(
            METROLMS_CSP_POLICY="default-src 'self'; object-src 'none'",
            METROLMS_CSP_REPORT_ONLY=True,
        ):
            resp_ro = middleware(request)
            self.assertEqual(resp_ro["Content-Security-Policy-Report-Only"], "default-src 'self'; object-src 'none'")
            self.assertNotIn("Content-Security-Policy", resp_ro)

    def test_logging_redacting_filter_masks_sensitive_credentials(self):
        redactor = SensitiveDataRedactingFilter()
        record = logging.LogRecord(
            name="apps.identity",
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg="Auth debug password=%s sessionid=abc123token csrftoken=xyz999",
            args=("SuperSecret!123",),
            exc_info=None,
        )
        self.assertTrue(redactor.filter(record))
        rendered = record.getMessage()
        self.assertNotIn("SuperSecret!123", rendered)
        self.assertNotIn("abc123token", rendered)
        self.assertNotIn("xyz999", rendered)
        self.assertIn("password=[REDACTED]", rendered)
        self.assertIn("sessionid=[REDACTED]", rendered)
        self.assertIn("csrftoken=[REDACTED]", rendered)

    def test_developer_role_preserved_and_server_side_session_authoritative(self):
        now = timezone.now()
        dev_role, _ = RolePolicy.objects.get_or_create(
            role_key="developer",
            defaults={
                "default_capabilities_json": sorted(ROLE_DEFAULT_CAPABILITIES["developer"]),
                "updated_at": now,
                "updated_by": "system",
            },
        )
        trainee_role, _ = RolePolicy.objects.get_or_create(
            role_key="trainee",
            defaults={
                "default_capabilities_json": sorted(ROLE_DEFAULT_CAPABILITIES["trainee"]),
                "updated_at": now,
                "updated_by": "system",
            },
        )
        marital, _ = MaritalStatusCatalog.objects.get_or_create(code="single", defaults={"name_ar": "أعزب"})
        military, _ = MilitaryServiceStatusCatalog.objects.get_or_create(
            code="completed", defaults={"name_ar": "أنهى الخدمة"}
        )
        metro_line, _ = MetroLine.objects.get_or_create(name_ar="الخط الأول")

        dev_user = User.objects.create_user(
            phone_e164="+201099001122",
            password="DevStrongPassword!2026",
            role=dev_role,
            full_name="Platform Developer",
            national_id="29901010101122",
            marital_status=marital,
            appointment_date=datetime.date(2020, 1, 1),
            military_service_status=military,
            educational_qualification="بكالوريوس هندسة",
            address="القاهرة",
            date_of_birth=datetime.date(1992, 1, 1),
            metro_line=metro_line,
        )
        trainee = User.objects.create_user(
            phone_e164="+201099001133",
            password="TraineeStrongPassword!2026",
            role=trainee_role,
            full_name="Field Trainee",
            national_id="29901010101133",
            marital_status=marital,
            appointment_date=datetime.date(2021, 1, 1),
            military_service_status=military,
            educational_qualification="دبلوم فني",
            address="الجيزة",
            date_of_birth=datetime.date(1996, 1, 1),
            metro_line=metro_line,
        )

        # 1. Authentic Developer session succeeds via Django session auth and retains elevated capabilities
        dev_client = APIClient(enforce_csrf_checks=True)
        csrf_resp = dev_client.get("/api/auth/csrf")
        self.assertEqual(csrf_resp.status_code, 200)
        csrf_token = csrf_resp.cookies.get("csrftoken").value

        login_resp = dev_client.post(
            "/api/auth/login",
            {"phone_e164": "+201099001122", "password": "DevStrongPassword!2026"},
            format="json",
            HTTP_X_CSRFTOKEN=csrf_token,
        )
        self.assertEqual(login_resp.status_code, 200)
        me_resp = dev_client.get("/api/auth/me")
        self.assertEqual(me_resp.status_code, 200)
        self.assertEqual(me_resp.json()["data"]["user"]["role"], "developer")
        self.assertEqual(me_resp.json()["data"]["user"]["id"], str(dev_user.id))

        audit_resp = dev_client.get("/api/admin/audit")
        self.assertEqual(audit_resp.status_code, 200)

        # 2. Trainee CANNOT impersonate Developer via forged client headers (USR_DEV_001 / X-Role)
        trainee_client = APIClient(enforce_csrf_checks=True)
        t_csrf = trainee_client.get("/api/auth/csrf").cookies.get("csrftoken").value
        t_login = trainee_client.post(
            "/api/auth/login",
            {"phone_e164": "+201099001133", "password": "TraineeStrongPassword!2026"},
            format="json",
            HTTP_X_CSRFTOKEN=t_csrf,
        )
        self.assertEqual(t_login.status_code, 200)

        forged_audit = trainee_client.get(
            "/api/admin/audit",
            HTTP_X_USER_ID="USR_DEV_001",
            HTTP_X_USER_ROLE="developer",
        )
        self.assertEqual(forged_audit.status_code, 403)
        self.assertNotEqual(str(trainee.id), str(dev_user.id))
