# MetroLMS — Ubuntu Server Docker Deployment Guide

> **Document Status:** `ACTIVE — AUTHORITATIVE`
> **Target OS:** Ubuntu Server 22.04 LTS / 24.04 LTS (x86_64)
> **Container Runtime:** Docker Engine + Docker Compose v2 (Linux Containers)
> **Database Engine:** Microsoft SQL Server 2019 Linux Container (`mcr.microsoft.com/mssql/server:2019-latest`)
> **Last Updated:** 2026-12-30

---

## 1. Architecture Overview

MetroLMS runs on Ubuntu Server as a self-contained, two-container Docker Compose stack managed by `docker-compose.linux.yml`. All base images are hosted on **Microsoft Container Registry (`mcr.microsoft.com`)**, eliminating Docker Hub rate limits and ensuring reliable builds inside enterprise proxy networks.

| Component | Container Name | Image | Fixed IP (`lms_network`) | Ports | Persistent Storage |
| --- | --- | --- | --- | --- | --- |
| **Application (Frontend + Backend)** | `metro-lms` | `metrolms-app:linux` (built from `Dockerfile.linux`, ~436 MB) | `172.20.0.10` | `8000:8000` | `/srv/metrolms/media` → `/var/metrolms/media` |
| **Database (SQL Server 2019)** | `metro-lms-db` | `mcr.microsoft.com/mssql/server:2019-latest` | `172.20.0.20` | `127.0.0.1:1433:1433` | Named volume `metrolms_mssql_data` → `/var/opt/mssql` + `/srv/metrolms/backups` → `/var/opt/mssql/backup` |

### Key Implementation Files
- `Dockerfile.linux` — Multi-stage build:
  - **Stage 1 (`frontend-builder`):** `mcr.microsoft.com/azurelinux/base/nodejs:24.23` builds the production React SPA (`frontend/dist`).
  - **Stage 2 (Runtime):** `mcr.microsoft.com/mirror/docker/library/ubuntu:24.04` with Python 3.12, Microsoft ODBC Driver 18 for SQL Server (`msodbcsql18`), `pyodbc`, `mssql-django`, Waitress WSGI (single-process, 16 threads), and WhiteNoise static serving.
- `docker/linux-entrypoint.sh` — Startup orchestration script that waits for SQL Server readiness, creates the `MetroLMS` database on first boot, runs Django checks and migrations, imports workforce records idempotently, and launches Waitress.
- `docker-compose.linux.yml` — Declarative definition locking fixed IPs, subnet (`172.20.0.0/16`), port bindings, healthchecks, volumes, and `restart: unless-stopped`.
- `backend/.env.linux.example` — Environment variable template (copied to gitignored `backend/.env.linux` on the target server).

---

## 2. Server Prerequisites

- **OS:** Ubuntu Server 22.04 LTS or 24.04 LTS (64-bit x86_64)
- **Minimum Hardware:** 4 vCPU, 8 GB RAM (SQL Server 2019 Linux requires at least 2 GB RAM), 50+ GB free disk space (plus space for course videos in `/srv/metrolms/media`)
- **Network Access:**
  - Online deployment: outbound HTTPS access to `mcr.microsoft.com`, `packages.microsoft.com`, `archive.ubuntu.com`, `registry.npmjs.org`, and `pypi.org` (directly or via enterprise proxy).
  - Offline / air-gapped deployment: pre-saved `.tar` image archives (`metrolms-app-linux.tar` and `mssql-2019-linux.tar`) transferred to the server.

---

## 3. First-Time Setup on Ubuntu Server

### Step 1: Install Docker Engine and Enable Auto-Start on Reboot
Run once as a sudo-enabled user:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
sudo systemctl enable --now docker
```

Log out and log back in (or run `newgrp docker`) so your user can run `docker` without `sudo`.

Verify Docker and Compose v2:
```bash
docker --version
docker compose version
```

> **Enterprise Proxy Note:** If the Ubuntu server reaches the internet through an HTTP proxy (e.g., `http://192.168.252.4:8080`), configure Docker's systemd drop-in before pulling images:
> ```bash
> sudo mkdir -p /etc/systemd/system/docker.service.d
> sudo tee /etc/systemd/system/docker.service.d/http-proxy.conf >/dev/null <<'EOF'
> [Service]
> Environment="HTTP_PROXY=http://192.168.252.4:8080"
> Environment="HTTPS_PROXY=http://192.168.252.4:8080"
> Environment="NO_PROXY=localhost,127.0.0.1,172.20.0.0/16"
> EOF
> sudo systemctl daemon-reload
> sudo systemctl restart docker
> ```

---

### Step 2: Prepare Persistent Host Directories and Repository

```bash
sudo mkdir -p /srv/metrolms/media /srv/metrolms/backups
sudo chown -R "$USER:$USER" /srv/metrolms

cd /srv
git clone https://github.com/Motaweh22/MetroLMS.git
cd /srv/MetroLMS
```

> If you are migrating existing course videos/files from an older server, copy them into `/srv/metrolms/media` before launching the stack.

---

### Step 3: Create and Configure `backend/.env.linux`

Copy the template and generate a strong secret key:

```bash
cp backend/.env.linux.example backend/.env.linux
python3 -c "import secrets; print(secrets.token_urlsafe(50))"
nano backend/.env.linux
```

Update these required settings in `backend/.env.linux`:

1. **`DJANGO_SECRET_KEY`** — Paste the generated 50+ character random string (production settings reject weak/default keys).
2. **`DJANGO_ALLOWED_HOSTS`** — Replace `<SERVER_IP>` with the server's LAN IP and/or hostname (wildcard `*` is prohibited in production):
   ```dotenv
   DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1,172.20.0.10,192.168.1.50
   ```
3. **`CSRF_TRUSTED_ORIGINS`** — Must include the exact scheme, host, and port users visit in their browser:
   ```dotenv
   CSRF_TRUSTED_ORIGINS=http://localhost:8000,http://127.0.0.1:8000,http://192.168.1.50:8000
   ```
4. **`DB_PASSWORD` and `SA_PASSWORD`** — Set both to the **exact same strong password** (at least 8 characters containing uppercase, lowercase, digits, and symbols):
   ```dotenv
   DB_PASSWORD=YourStrongSqlPassword#2026
   SA_PASSWORD=YourStrongSqlPassword#2026
   ```
5. **HTTPS / Reverse Proxy (Optional):**
   - For internal HTTP LAN access, leave `SESSION_COOKIE_SECURE=False` and `CSRF_COOKIE_SECURE=False`.
   - When terminating TLS behind Nginx / Caddy / IIS, set `SESSION_COOKIE_SECURE=True`, `CSRF_COOKIE_SECURE=True`, `SECURE_HSTS_SECONDS=3600`, and list the proxy IP in `METROLMS_TRUSTED_PROXY_IPS`.

Restrict file permissions on the secret env file:
```bash
chmod 600 backend/.env.linux
```

---

### Step 4: Configure Host Firewall (UFW)

If UFW is enabled on Ubuntu Server, allow inbound access on port `8000` (or your custom `METROLMS_DOCKER_BIND` port):

```bash
sudo ufw allow 8000/tcp
sudo ufw status
```

> Port `1433` for SQL Server is bound to `127.0.0.1:1433` by default and is **not** exposed to the external network.

---

### Step 5: Start the Stack

#### Option A — Online Deployment (Server Has Internet/Proxy Access)
```bash
cd /srv/MetroLMS
docker compose -f docker-compose.linux.yml up -d --build
```

#### Option B — Offline Deployment (Pre-Built `.tar` Archives)
On the build machine (with Docker in Linux Containers mode), export both images:
```bash
docker build -f Dockerfile.linux -t metrolms-app:linux .
docker save -o metrolms-app-linux.tar metrolms-app:linux
docker pull mcr.microsoft.com/mssql/server:2019-latest
docker save -o mssql-2019-linux.tar mcr.microsoft.com/mssql/server:2019-latest
```

Transfer both `.tar` files to the Ubuntu server, load them, and start Compose without building:
```bash
docker load -i metrolms-app-linux.tar
docker load -i mssql-2019-linux.tar

cd /srv/MetroLMS
docker compose -f docker-compose.linux.yml up -d --no-build
```

---

### Step 6: Verify First-Boot Initialization & What Gets Populated in SQL Server

Follow the startup logs:
```bash
docker logs -f metro-lms
```

Press `Ctrl + C` once you see:
```text
INFO waitress ... Serving on http://0.0.0.0:8000
```

Verify container health and fixed IP assignments:
```bash
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
docker inspect metro-lms metro-lms-db --format "{{.Name}} => {{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}"
curl -fsS http://127.0.0.1:8000/api/auth/csrf
```

Expected output:
- `/metro-lms => 172.20.0.10`
- `/metro-lms-db => 172.20.0.20`
- `{"status":"OK","data":{"csrfReady":true}}`

---

## 4. What Happens on First Boot (SQL Server Data Initialization)

On a brand-new empty SQL Server 2019 instance, `docker/linux-entrypoint.sh` executes a deterministic, idempotent 5-stage pipeline before serving HTTP traffic:

| Stage | Command / Action | What Is Written to SQL Server (`dbo` schema) | Behavior on Subsequent Restarts |
| --- | --- | --- | --- |
| **1. DB Wait & Provision** | Python `pyodbc` loop against `master` (`172.20.0.20:1433`, up to 120s) | Runs `CREATE DATABASE [MetroLMS]` if `DB_ID('MetroLMS')` is `NULL` (`METROLMS_AUTO_CREATE_DB=True`). | Verifies `MetroLMS` exists and continues immediately (~0.2s). |
| **2. System Check** | `manage.py check --settings=config.settings.production` | Read-only validation of Django settings, security flags, and model integrity. | Always runs (~0.5s). |
| **3. Schema & Reference Seed** | `manage.py migrate --noinput` | Creates all tables across 11 apps and seeds **clean production reference catalogs** (detailed below). | Prints `No migrations to apply.` unless a new release adds migrations. |
| **4. Workforce Sync** | `manage.py import_workforce_sync` | Imports new employees, job titles, org links, and historical training from `/app/data/MetroLMS_Platform_Import_Ready.xlsx`. | Scans by `national_id` and skips existing rows (`0` duplicates). |
| **5. WSGI Server** | `exec waitress-serve --port=8000 --threads=16` | Serves the React SPA + Django REST API on `http://0.0.0.0:8000`. | Starts cleanly with PID 1 signal handling (`SIGTERM`). |

### Exact Reference & Seed Data Populated in SQL Server

1. **Role Policies (`dbo.identity_rolepolicy`) — 6 rows:**
   Seeds the 6 canonical roles (`developer`, `super_admin`, `admin`, `assistant_admin`, `lecturer`, `trainee`) with their default capability matrices (`identity.0015_seed_default_role_policies`).
2. **Metro Lines (`dbo.organization_metroline`) — 3 rows:**
   `الخط الأول` (Line 1), `الخط الثاني` (Line 2), and `الخط الثالث` (Line 3).
3. **Egyptian HR Lookups (`dbo.organization_maritalstatuscatalog`, `dbo.organization_militaryservicestatuscatalog`) — 10 rows:**
   4 marital statuses (`single`, `married`, `divorced`, `widowed`) and 6 military service statuses (`completed`, `final_exemption`, `temporary_exemption`, `postponed`, `not_called`, `not_applicable`).
4. **Official Sectors & General Departments (`dbo.organization_sector`, `dbo.organization_organizationaldepartment`):**
   9 official Cairo Metro sectors + the `يتبع العضو المنتدب` grouping + 38 official General Departments (`الإدارة العامة ...`), with all legacy demo seed rows removed (`organization.0017` and `0018`).
5. **Leadership Ranks (`dbo.organization_leadershiptitlecatalog`) — 7 rows:**
   Only the 7 real Cairo Metro leadership titles ordered hierarchically from highest to lowest (`العضو المنتدب / رئيس مجلس الادارة` → `رئيس قطاع / مساعد رئيس الشركة` → `مدير عام تنفيذي` → `مدير عام` → `مدير إدارة / منسق ممتاز` → `رئيس قسم / منسق` → `مشرف / رئيس وردية`).
6. **Retirement Policy (`dbo.organization_organizationpolicysettings`) — 1 row:**
   Official retirement age initialized to `60` years (configurable from the UI).
7. **Workforce Import (`import_workforce_sync`) — Bundled Excel Dataset:**
   - **Employees (`dbo.identity_user`):** 5,493 employee records created with `role='trainee'`, `status='Active'` (or `'Suspended'` per sheet), computed `age`, `expected_retirement_date`, and default password `Metro@2027`.
   - **Job Titles & Org Assignments (`dbo.organization_jobtitle`, `dbo.organization_userorganizationaldepartment`, `dbo.organization_userjobtitle`, `dbo.organization_departmentjobtitle`):** 45 real job titles, 5,489 department links, and 5,489 job-title links (employees with a Sector but no specific General Department are linked to that Sector's `غير محدد` department so Sector membership is preserved).
   - **Historical Training Records (`dbo.organization_historicalservicetrainingrecord`):** 491 historical training records linked to their respective employees.

> **Security Note:** Zero demo/test accounts (`01000000001`–`01000000006`) are ever seeded in production mode. Every restart after the initial boot completes in **under 5 seconds** without duplicating any rows.

---

## 5. Initial Administrator Promotion & First Login

All employees imported from the workforce spreadsheet start with the `trainee` role and the default initial password `Metro@2027`.

### Promote an Initial `super_admin`
Replace `+201XXXXXXXXX` with the administrator's registered Egyptian mobile number in E.164 format:

```bash
docker exec metro-lms python manage.py shell --settings=config.settings.production -c \
  "from apps.identity.models import User; print(User.objects.filter(phone_e164='+201XXXXXXXXX').update(role_id='super_admin'))"
```

A return value of `1` confirms the promotion. Open `http://<SERVER_IP>:8000`, sign in with that phone number and `Metro@2027`, and immediately update the password.

### Optional: Temporary 6-Role Test Accounts (Staging Only)
For pre-launch testing only, you may temporarily seed the 6 role test accounts (`01000000001`–`01000000006`, password `MetroTest@2026`):
```bash
docker exec -e DJANGO_SETTINGS_MODULE=config.settings.development metro-lms \
  python manage.py seed_demo_roles --settings=config.settings.development
```

Remove all 6 test accounts before going live:
```bash
docker exec metro-lms python manage.py seed_demo_roles --delete --settings=config.settings.production
```

---

## 6. Database Connectivity & Relocation Scenarios

### Scenario A — Default Local SQL Server 2019 Container (Automatic)
No manual database wiring is required. Both containers share `lms_network` (`172.20.0.0/16`), and `metro-lms` (`172.20.0.10`) connects automatically to `metro-lms-db` (`172.20.0.20:1433`) using `ODBC Driver 18 for SQL Server` with `DB_TRUST_SERVER_CERTIFICATE=True` from `backend/.env.linux`.

### Scenario B — Connecting with SSMS or Azure Data Studio
By default, SQL Server port `1433` is bound only to `127.0.0.1:1433` on the Ubuntu host for security.
- **Recommended (SSH Tunnel from your workstation):**
  ```bash
  ssh -L 1433:127.0.0.1:1433 <ubuntu_user>@<UBUNTU_SERVER_IP>
  ```
  Then connect in SSMS to `127.0.0.1,1433` using **SQL Server Authentication** (`sa` + `SA_PASSWORD`) and enable **Trust server certificate**.
- **LAN Direct Access (isolated internal networks only):** Start Compose with `MSSQL_HOST_BIND=1433` and allow `sudo ufw allow 1433/tcp`.

### Scenario C — Relocating the Database to an External SQL Server (Different IP / Host)
If SQL Server is moved to a separate server on the network:

1. Edit `backend/.env.linux` with the new SQL Server host and credentials:
   ```dotenv
   DB_HOST=<NEW_SQL_SERVER_IP>
   DB_PORT=1433
   DB_NAME=MetroLMS
   DB_USER=<SQL_LOGIN_USER>
   DB_PASSWORD=<SQL_LOGIN_PASSWORD>
   DB_TRUST_SERVER_CERTIFICATE=True
   ```
2. On the external SQL Server, verify:
   - **TCP/IP** is enabled on port `1433`.
   - Firewall allows inbound TCP `1433` from the Ubuntu server's IP.
   - The SQL Login (`DB_USER`) has `db_owner` permissions on `MetroLMS` (and `dbcreator` only if `METROLMS_AUTO_CREATE_DB=True` on a brand-new DB).
3. Stop the local SQL container and recreate only `metro-lms`:
   ```bash
   cd /srv/MetroLMS
   docker compose -f docker-compose.linux.yml stop mssql
   docker compose -f docker-compose.linux.yml up -d --no-deps --force-recreate metrolms
   ```
   > **Permanent External DB Note:** If you will no longer use the local `mssql` container, remove or comment out the `mssql:` service and `depends_on:` block in `docker-compose.linux.yml` so future `docker compose up -d` calls only manage `metro-lms`.

### Scenario D — Moving SQL Server Data Files to a Larger Disk on the Same Ubuntu Server
By default, `metro-lms-db` stores its `.mdf`/`.ldf` files in the Docker named volume `metrolms_mssql_data` (`/var/lib/docker/volumes/metrolms_mssql_data/_data`). To move them to a larger partition (e.g., `/mnt/data/mssql`):

1. Stop both containers cleanly so SQL Server flushes and closes all database files:
   ```bash
   cd /srv/MetroLMS
   docker compose -f docker-compose.linux.yml down
   ```
2. Copy the files and assign ownership to the SQL Server Linux container UID (`10001`):
   ```bash
   sudo mkdir -p /mnt/data/mssql
   sudo cp -a /var/lib/docker/volumes/metrolms_mssql_data/_data/. /mnt/data/mssql/
   sudo chown -R 10001:0 /mnt/data/mssql
   ```
3. In `docker-compose.linux.yml`, replace `- metrolms_mssql_data:/var/opt/mssql` with:
   ```yaml
   - /mnt/data/mssql:/var/opt/mssql
   ```
4. Bring the stack back up:
   ```bash
   docker compose -f docker-compose.linux.yml up -d
   ```

### Scenario E — Restoring an Existing `.bak` Backup (e.g., Migrating from Windows Server)
1. Copy your `MetroLMS.bak` file into `/srv/metrolms/backups/` on the Ubuntu host (mounted inside `metro-lms-db` at `/var/opt/mssql/backup/MetroLMS.bak`).
2. Stop the app container while restoring so no open sessions block the restore:
   ```bash
   docker compose -f docker-compose.linux.yml stop metrolms
   ```
3. Restore the database using `WITH MOVE` into SQL Server Linux's `/var/opt/mssql/data/` directory (replace `MetroLMS` and `MetroLMS_log` with the logical names returned by `RESTORE FILELISTONLY` if different):
   ```bash
   docker exec metro-lms-db /opt/mssql-tools/bin/sqlcmd -S localhost -U sa -P "<SA_PASSWORD>" -Q \
     "RESTORE DATABASE [MetroLMS] FROM DISK = N'/var/opt/mssql/backup/MetroLMS.bak' WITH MOVE N'MetroLMS' TO N'/var/opt/mssql/data/MetroLMS.mdf', MOVE N'MetroLMS_log' TO N'/var/opt/mssql/data/MetroLMS_log.ldf', REPLACE, STATS = 10;"
   ```
4. Start `metro-lms` again — any pending migrations will apply automatically:
   ```bash
   docker compose -f docker-compose.linux.yml start metrolms
   docker logs -f metro-lms
   ```

---

## 7. Persistent Configuration, Reboots & Upgrades

Because all container parameters are declared in `docker-compose.linux.yml` and Docker is enabled via `systemd`:

- **Server Reboots / Container Restarts:** Both `metro-lms-db` (`172.20.0.20`) and `metro-lms` (`172.20.0.10`) restart automatically with the exact same network, IPs, ports, environment variables, database volume, and media directory. Never use manual `docker run` commands.
- **Restarting Services Manually:**
  ```bash
  cd /srv/MetroLMS
  docker compose -f docker-compose.linux.yml restart metrolms
  ```
- **Upgrading to a New Release (Online):**
  ```bash
  cd /srv/MetroLMS
  git pull
  docker compose -f docker-compose.linux.yml up -d --build
  ```
- **Upgrading from an Offline `.tar` Image:**
  ```bash
  docker load -i metrolms-app-linux.tar
  cd /srv/MetroLMS
  docker compose -f docker-compose.linux.yml up -d --no-build
  ```

---

## 8. Backup, Restore & Maintenance

### Database Backup (`.bak`)
Backups written to `/var/opt/mssql/backup` inside `metro-lms-db` appear immediately on the host under `/srv/metrolms/backups`:

```bash
BACKUP_FILE="MetroLMS_$(date +%Y%m%d_%H%M%S).bak"
docker exec metro-lms python -c "
import os, pyodbc
conn = pyodbc.connect(
    f\"DRIVER={{{os.environ['DB_ODBC_DRIVER']}}};SERVER={os.environ['DB_HOST']},{os.environ['DB_PORT']};DATABASE=master;UID={os.environ['DB_USER']};PWD={os.environ['DB_PASSWORD']};Encrypt=yes;TrustServerCertificate=yes;\",
    autocommit=True,
)
conn.cursor().execute(\"BACKUP DATABASE [MetroLMS] TO DISK = N'/var/opt/mssql/backup/${BACKUP_FILE}' WITH COMPRESSION, INIT\")
print('Backup saved to /srv/metrolms/backups/${BACKUP_FILE}')
"
```

### Media Storage Backup
Archive or sync `/srv/metrolms/media` to off-host backup storage:
```bash
tar -czf "/srv/metrolms/backups/media_$(date +%Y%m%d).tar.gz" -C /srv/metrolms media
```

### Reclaim Disk Space from Deleted Chapters / Orphaned Media
```bash
# Preview unreferenced media files first
docker exec metro-lms python manage.py cleanup_orphaned_media --dry-run --settings=config.settings.production

# Permanently remove unreferenced files and empty folders
docker exec metro-lms python manage.py cleanup_orphaned_media --settings=config.settings.production
```

### Clean Up Old Unused Docker Images After Upgrades
```bash
docker image prune -f
```

---

## 9. Troubleshooting

| Symptom | Likely Cause | Resolution |
| --- | --- | --- |
| `ImproperlyConfigured: DJANGO_SECRET_KEY ...` | Default or short secret key in `backend/.env.linux` | Generate a >=50-char random key and restart: `docker compose -f docker-compose.linux.yml up -d` |
| `DisallowedHost` or HTTP 403 CSRF error on login | Missing server IP/origin in `backend/.env.linux` | Add the exact browser URL to `DJANGO_ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS`, then run `docker compose -f docker-compose.linux.yml up -d` |
| Login succeeds then immediately redirects back to `/login` | `SESSION_COOKIE_SECURE=True` while accessing over plain `http://` | Set `SESSION_COOKIE_SECURE=False` and `CSRF_COOKIE_SECURE=False` for HTTP LAN, or serve over HTTPS |
| `metro-lms-db` exits immediately on startup | `SA_PASSWORD` does not meet SQL Server complexity rules or host has <2 GB free RAM | Check `docker logs metro-lms-db`; set an 8+ char password with upper/lower/digit/symbol in both `DB_PASSWORD` and `SA_PASSWORD` |
| `network lms_network ... already exists` | A manually created `lms_network` exists outside Compose | Run `docker network rm lms_network` once (after stopping old containers) and re-run `docker compose -f docker-compose.linux.yml up -d` |
| View live logs for either service | Diagnostics | `docker logs -f metro-lms` or `docker logs -f metro-lms-db` |
