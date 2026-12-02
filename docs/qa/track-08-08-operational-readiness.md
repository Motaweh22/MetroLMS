# Track 8 — Operational Readiness & Recovery Assessment

> **Document ID:** `track-08-08-operational-readiness`
> **Track:** Track 8 — Final Pre-Production Exit Gate & Production Readiness Verification
> **Date:** 2026-12-02

---

## 1. Operational Readiness Matrix

| Operational Domain | Current Evidence | Status | Release Impact |
| :--- | :--- | :---: | :--- |
| **SQL Server Backup & Restore Verification** | No executed SQL Server backup schedule, off-host backup retention policy, or verified restore-drill evidence exists in the repository or staging environment; RPO/RTO targets are not formally defined. | **UNVERIFIED / GAP** | **HIGH (Operational Release Blocker)** — Must execute and document at least one verified SQL Server backup + restore drill on target Windows Server before Production cutover. |
| **Application Logging & Sensitive-Data Redaction** | `SensitiveDataRedactingFilter` & structured `LOGGING` verified in `config/settings/production.py` (Track 3 tests pass); however, external log aggregation, disk rotation monitoring, and alerting on Windows Server are not yet provisioned. | **PARTIALLY VERIFIED** | **MEDIUM** — Confirm log rotation & Windows Event/monitoring alerts on target host. |
| **Deployment & Rollback Procedure** | `start-production.bat`, `Dockerfile.windows`, `docker-compose.windows.yml`, `requirements.txt`, and `collectstatic` exist and are hardened; however, the working tree currently has uncommitted Track 7 docs (not yet tagged as an immutable release artifact). | **PARTIALLY VERIFIED** | **HIGH (Release Reproducibility)** — Commit, review, and tag an immutable release commit before Production deployment. |
| **TLS / HTTPS / IIS ARR Reverse Proxy** | `production.py` configures `SESSION_COOKIE_SECURE=True`, `CSRF_COOKIE_SECURE=True`, `SECURE_HSTS_SECONDS=3600`, `SECURE_PROXY_SSL_HEADER`, and fail-closed `METROLMS_TRUSTED_PROXY_IPS`. Live IIS ARR TLS termination and firewall rules have not yet been verified on the production Windows Server. | **UNVERIFIED (Host Infra)** | **HIGH (Production Cutover Prerequisite)** — Verify live HTTPS + `Strict-Transport-Security` + `Secure` cookies behind IIS ARR on staging/prod host. |
| **Scheduled Group Auto-Renewal (`process_due_group_renewals`)** | Management command + idempotent SQL Server row-locked `job_runner.py` verified (`test_04`). Windows Task Scheduler 6-hour job registration on target Windows Server must be verified during deployment. | **PARTIALLY VERIFIED** | **MEDIUM** — Verify Windows Task Scheduler entry during server provisioning. |
