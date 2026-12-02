"""Production Django settings for MetroLMS (Windows Server 2022 + SQL Server)."""
from __future__ import annotations

import os
from django.core.exceptions import ImproperlyConfigured

from .base import *  # noqa: F401, F403

_INSECURE_SECRET_KEYS = frozenset(
    {
        "",
        "dev-insecure-placeholder-key",
        "replace-with-secure-random-secret-key",
        "changeme",
        "secret",
        "insecure",
    }
)
_MIN_SECRET_KEY_LENGTH = 32


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw.strip())
    except ValueError as exc:
        raise ImproperlyConfigured(f"Environment variable {name} must be an integer.") from exc


def validate_production_settings(
    *,
    secret_key: str,
    allowed_hosts: list[str],
    database_config: dict,
) -> None:
    """Fail fast when required production security or database settings are missing or unsafe."""
    normalized_secret = (secret_key or "").strip()
    if (
        normalized_secret.lower() in _INSECURE_SECRET_KEYS
        or normalized_secret.lower().startswith("dev-")
        or normalized_secret.lower().startswith("replace-with-")
        or len(normalized_secret) < _MIN_SECRET_KEY_LENGTH
    ):
        raise ImproperlyConfigured(
            "DJANGO_SECRET_KEY must be explicitly configured with a strong random value "
            f"(minimum {_MIN_SECRET_KEY_LENGTH} characters) when running config.settings.production."
        )

    if not allowed_hosts or any(host.strip() == "*" for host in allowed_hosts):
        raise ImproperlyConfigured(
            "DJANGO_ALLOWED_HOSTS must be a non-empty list of explicit hostnames/IPs "
            "(wildcard '*' is prohibited in production)."
        )

    if database_config.get("ENGINE") != "mssql":
        raise ImproperlyConfigured(
            "MetroLMS production requires Microsoft SQL Server (ENGINE='mssql' per D-DB-01)."
        )
    if not str(database_config.get("NAME") or "").strip():
        raise ImproperlyConfigured("DB_NAME must be configured in production.")
    if not str(database_config.get("HOST") or "").strip():
        raise ImproperlyConfigured("DB_HOST must be configured in production.")


# ---------------------------------------------------------------------------
# Strict Production Runtime Mode (BUG-017)
# ---------------------------------------------------------------------------
DEBUG = False

validate_production_settings(
    secret_key=SECRET_KEY,  # noqa: F405
    allowed_hosts=ALLOWED_HOSTS,  # noqa: F405
    database_config=DATABASES["default"],  # noqa: F405
)

# ---------------------------------------------------------------------------
# WhiteNoise Static Delivery & CSP Middleware
# ---------------------------------------------------------------------------
MIDDLEWARE = list(MIDDLEWARE)  # noqa: F405
if "whitenoise.middleware.WhiteNoiseMiddleware" not in MIDDLEWARE:
    MIDDLEWARE.insert(1, "whitenoise.middleware.WhiteNoiseMiddleware")
if "shared.middleware.security.ContentSecurityPolicyMiddleware" not in MIDDLEWARE:
    MIDDLEWARE.append("shared.middleware.security.ContentSecurityPolicyMiddleware")

# ---------------------------------------------------------------------------
# Cookie, HTTPS, HSTS, Frame, and Header Hardening (D-AUTH-01 / BUG-017)
# ---------------------------------------------------------------------------
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = os.environ.get("SESSION_COOKIE_SAMESITE", "Lax").strip() or "Lax"
CSRF_COOKIE_SAMESITE = os.environ.get("CSRF_COOKIE_SAMESITE", "Lax").strip() or "Lax"
SESSION_COOKIE_SECURE = _env_bool("SESSION_COOKIE_SECURE", default=True)
CSRF_COOKIE_SECURE = _env_bool("CSRF_COOKIE_SECURE", default=True)

SECURE_SSL_REDIRECT = _env_bool("SECURE_SSL_REDIRECT", default=False)
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
# SAMEORIGIN blocks third-party clickjacking while permitting same-origin /api/media/... PDF iframes
X_FRAME_OPTIONS = "SAMEORIGIN"

# Safe HSTS rollout: 1 hour (3600s) default when HTTPS cookies are enabled; 0 when explicitly HTTP LAN.
# Operators may ramp SECURE_HSTS_SECONDS to 31536000 after verifying TLS across all origins.
SECURE_HSTS_SECONDS = _env_int("SECURE_HSTS_SECONDS", default=3600 if SESSION_COOKIE_SECURE else 0)
SECURE_HSTS_INCLUDE_SUBDOMAINS = _env_bool("SECURE_HSTS_INCLUDE_SUBDOMAINS", default=False)
SECURE_HSTS_PRELOAD = _env_bool("SECURE_HSTS_PRELOAD", default=False)

# Reverse proxy support (IIS ARR / URL Rewrite terminating TLS)
# Client IP rate-limiting remains fail-closed via METROLMS_TRUSTED_PROXY_IPS (BUG-016)
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
USE_X_FORWARDED_HOST = _env_bool("USE_X_FORWARDED_HOST", default=True)

# ---------------------------------------------------------------------------
# Content Security Policy (CSP) — Compatible with React SPA, MSE Video & Embeds
# ---------------------------------------------------------------------------
_DEFAULT_CSP_DIRECTIVES = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "media-src 'self' blob: mediastream:",
    "connect-src 'self'",
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://drive.google.com https://docs.google.com https://view.officeapps.live.com",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
]
METROLMS_CSP_POLICY = os.environ.get("METROLMS_CSP_POLICY", "; ".join(_DEFAULT_CSP_DIRECTIVES)).strip()
METROLMS_CSP_REPORT_ONLY = _env_bool("METROLMS_CSP_REPORT_ONLY", default=False)

# ---------------------------------------------------------------------------
# Structured Production Logging (No Secrets / Cookies / Tokens)
# ---------------------------------------------------------------------------
_LOG_LEVEL = os.environ.get("DJANGO_LOG_LEVEL", "INFO").strip().upper() or "INFO"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {
        "redact_secrets": {
            "()": "shared.logging_filters.SensitiveDataRedactingFilter",
        },
    },
    "formatters": {
        "structured": {
            "format": "%(asctime)s %(levelname)s %(name)s [pid=%(process)d tid=%(thread)d] %(message)s",
            "datefmt": "%Y-%m-%dT%H:%M:%S%z",
        },
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "structured",
            "filters": ["redact_secrets"],
        },
    },
    "root": {
        "handlers": ["console"],
        "level": _LOG_LEVEL,
    },
    "loggers": {
        "django": {
            "handlers": ["console"],
            "level": _LOG_LEVEL,
            "propagate": False,
        },
        "django.request": {
            "handlers": ["console"],
            "level": "WARNING",
            "propagate": False,
        },
        "django.security": {
            "handlers": ["console"],
            "level": "INFO",
            "propagate": False,
        },
        "apps": {
            "handlers": ["console"],
            "level": _LOG_LEVEL,
            "propagate": False,
        },
    },
}
