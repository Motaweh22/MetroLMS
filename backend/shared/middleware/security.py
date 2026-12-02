"""Production HTTP security headers middleware for MetroLMS."""
from __future__ import annotations

from django.conf import settings
from django.http import HttpRequest, HttpResponse


class ContentSecurityPolicyMiddleware:
    """Attach Content-Security-Policy (or Report-Only) header from Django settings."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        response = self.get_response(request)
        policy = getattr(settings, "METROLMS_CSP_POLICY", "")
        if not policy:
            return response
        header_name = (
            "Content-Security-Policy-Report-Only"
            if getattr(settings, "METROLMS_CSP_REPORT_ONLY", False)
            else "Content-Security-Policy"
        )
        if header_name not in response:
            response[header_name] = policy
        return response
