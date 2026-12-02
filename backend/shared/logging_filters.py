"""Structured logging helpers and secret redaction filters for MetroLMS."""
from __future__ import annotations

import logging
import re

_SENSITIVE_ASSIGNMENT_RE = re.compile(
    r"(?i)\b(password|passwd|secret|secret_key|django_secret_key|token|csrftoken|sessionid|cookie|authorization|db_password)\b(\s*[:=]\s*)([^\s,;'\"]+)"
)


class SensitiveDataRedactingFilter(logging.Filter):
    """Redact common credential/secret key=value patterns before log emission."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            rendered = record.getMessage()
            sanitized = _SENSITIVE_ASSIGNMENT_RE.sub(r"\1\2[REDACTED]", rendered)
            if sanitized != rendered:
                record.msg = sanitized
                record.args = ()
        except Exception:
            # Never break logging if a record has unusual formatting args
            pass
        return True
