# MetroLMS — Ubuntu Server Docker Deployment Guide

> **Document Status:** `ACTIVE — AUTHORITATIVE`
> **Target OS:** Ubuntu Server 22.04 LTS / 24.04 LTS (x86_64)
> **Container Runtime:** Docker Engine + Docker Compose v2 (Linux Containers)
> **Database Engine:** Microsoft SQL Server 2019 Linux Container (`mcr.microsoft.com/mssql/server:2019-latest`)
> **Last Updated:** 2026-12-30

---

## 1. Architecture & Network Overview

MetroLMS runs on Ubuntu Server as a self-contained, two-container Docker Compose stack managed by `docker-compose.linux.yml`. All base images are hosted on **Microsoft Container Registry (`mcr.microsoft.com`)**, eliminating Docker Hub rate limits and ensuring reliable builds inside enterprise proxy networks.

| Component | Container Name | Image | Fixed IP (`lms_network`) | Ports | Persistent Storage |
| --- | --- | --- | --- | --- | --- |
| **Application (Frontend + Backend)** | `metro-lms` | `metrolms-app:linux` (built from `Dockerfile.linux`, ~436 MB) | `172.20.0.10` | `8000:8000` (or `127.0.0.1:8000` behind Nginx HTTPS) | `/srv/metrolms/media` → `/var/metrolms/media` |
| **Database (SQL Server 2019)** | `metro-lms-db` | `mcr.microsoft.com/mssql/server:2019-latest` | `172.20.0.20` | `127.0.0.1:1433:1433` | Named volume `metrolms_mssql_data` → `/var/opt/mssql` + `/srv/metrolms/backups` → `/var/opt/mssql/backup` |

### Key Deployment Files
- `Dockerfile.linux` — Multi-stage build:
  - **Stage 1 (`frontend-builder`):** `mcr.microsoft.com/azurelinux/base/nodejs:24.23` builds the production React SPA (`frontend/dist`).
  - **Stage 2 (Runtime):** `mcr.microsoft.com/mirror/docker/library/ubuntu:24.04` with Python 3.12, Microsoft ODBC Driver 18 for SQL Server (`msodbcsql18`), `pyodbc`, `mssql-django`, Waitress WSGI (single-process, 16 threads), and WhiteNoise static serving.
- `docker/linux-entrypoint.sh` — Startup orchestration script that waits for SQL Server readiness, creates the `MetroLMS` database on first boot, runs Django checks and migrations, imports workforce records idempotently, and launches Waitress.
- `docker-compose.linux.yml` — Declarative definition locking the `lms_network` bridge (`172.20.0.0/16`, gateway `172.20.0.1`), static IPs (`172.20.0.10` & `172.20.0.20`), port bindings, healthchecks, volumes, and `restart: unless-stopped`.
- `backend/.env.linux.example` — Environment variable template (copied to gitignored `backend/.env.linux` on the target server).

### Inspecting Docker Network & Fixed IPs
`docker-compose.linux.yml` creates and persists `lms_network` automatically on first launch. To inspect the network and container IPs at any time:
```bash
docker network ls
docker network inspect lms_network
docker network inspect lms_network --format '{{range .Containers}}{{.Name}} => {{.IPv4Address}}{{"\n"}}{{end}}'
```

> **Pre-Existing IT-Managed Network Note:** If an administrator already created `lms_network` manually with subnet `172.20.0.0/16` outside Compose, replace the `networks:` section at the bottom of `docker-compose.linux.yml` with `lms_network: { external: true }`.

---

## 2. Server Prerequisites

- **OS:** Ubuntu Server 22.04 LTS or 24.04 LTS (64-bit x86_64)
- **Minimum Hardware:** 4 vCPU, 8 GB RAM (SQL Server 2019 Linux requires at least 2 GB RAM), 50+ GB free disk space (plus storage for course videos in `/srv/metrolms/media`)
- **Network Access:**
  - **Online deployment:** Outbound HTTPS access to `mcr.microsoft.com`, `packages.microsoft.com`, `archive.ubuntu.com`, `registry.npmjs.org`, and `pypi.org` (directly or via enterprise proxy).
  - **Offline / air-gapped deployment:** Pre-saved `.tar` archives (`metrolms-app-linux.tar` and `mssql-2019-linux.tar`) transferred to the server.

---

## 3. First-Time Installation & Startup

### Step 1: Install Docker Engine & Enable Auto-Start on Reboot
Run once as a sudo-enabled user:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
sudo systemctl enable --now docker
```

Log out and log back in (or run `newgrp docker`), then verify:
```bash
docker --version
docker compose version
```

> **Enterprise Proxy Note:** If the Ubuntu server accesses the internet through an HTTP proxy (e.g., `http://192.168.252.4:8080`), configure Docker's systemd drop-in before pulling images:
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

### Step 2: Prepare Persistent Host Directories & Clone Repository

```bash
sudo mkdir -p /srv/metrolms/media /srv/metrolms/backups
sudo chown -R "$USER:$USER" /srv/metrolms

cd /srv
git clone https://github.com/Motaweh22/MetroLMS.git
cd /srv/MetroLMS
```

> If you are migrating existing course videos/files from an older server, copy them into `/srv/metrolms/media` before launching the stack.

### Step 3: Create and Configure `backend/.env.linux`

Copy the template and generate a strong secret key:

```bash
cp backend/.env.linux.example backend/.env.linux
python3 -c "import secrets; print(secrets.token_urlsafe(50))"
nano backend/.env.linux
```

Update these required settings in `backend/.env.linux`:

1. **`DJANGO_SECRET_KEY`** — Paste the generated 50+ character random string (production settings reject weak/default keys).
2. **`DJANGO_ALLOWED_HOSTS`** — Replace `<SERVER_IP>` with the server's LAN IP and/or domain (wildcard `*` is prohibited in production):
   ```dotenv
   DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1,172.20.0.10,192.168.1.50
   ```
3. **`CSRF_TRUSTED_ORIGINS`** — Must include the exact scheme, host, and port users visit in their browser:
   ```dotenv
   CSRF_TRUSTED_ORIGINS=http://localhost:8000,http://127.0.0.1:8000,http://192.168.1.50:8000
   ```
4. **`DB_PASSWORD` and `SA_PASSWORD`** — Set both to the **exact same strong password** (at least 8 characters with uppercase, lowercase, digits, and symbols):
   ```dotenv
   DB_PASSWORD=YourStrongSqlPassword#2026
   SA_PASSWORD=YourStrongSqlPassword#2026
   ```

Restrict file permissions on the secret env file:
```bash
chmod 600 backend/.env.linux
```

### Step 4: Configure Host Firewall (UFW)

For initial HTTP LAN verification, open port `8000` (when enabling HTTPS in Section 6, close `8000` and open `80` and `443` instead):

```bash
sudo ufw allow 8000/tcp
sudo ufw status
```

> Port `1433` for SQL Server is bound to `127.0.0.1:1433` by default and is **not** exposed to the external network.

### Step 5: Launch the Stack

#### Option A — Online Deployment (Server Has Internet / Proxy Access)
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

Transfer both `.tar` files to the Ubuntu server, load them, and launch without building:
```bash
docker load -i metrolms-app-linux.tar
docker load -i mssql-2019-linux.tar

cd /srv/MetroLMS
docker compose -f docker-compose.linux.yml up -d --no-build
```

### Step 6: Verify Startup Health & Fixed IPs

Follow the startup logs until Waitress reports ready:
```bash
docker logs -f metro-lms
```

Press `Ctrl + C` once you see:
```text
INFO waitress ... Serving on http://0.0.0.0:8000
```

Verify container health, fixed IP assignments, and API responsiveness:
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

## 4. First-Boot SQL Server Initialization (What Data Is Seeded)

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

> **Security Note:** Zero demo/test accounts (`01000000001`–`01000000006`) are ever seeded in production mode. Every restart after initial boot completes in **under 5 seconds** without duplicating any rows.

---

## 5. Initial Administrator Promotion & First Login

All employees imported from the workforce spreadsheet start with the `trainee` role and the default initial password `Metro@2027`.

### Promote an Initial `super_admin`
Replace `+201XXXXXXXXX` with the administrator's registered Egyptian mobile number in E.164 format:

```bash
docker exec metro-lms python manage.py shell --settings=config.settings.production -c \
  "from apps.identity.models import User; print(User.objects.filter(phone_e164='+201XXXXXXXXX').update(role_id='super_admin'))"
```

A return value of `1` confirms the promotion. Open `http://<SERVER_IP>:8000` (or `https://<DOMAIN>` after Section 6), sign in with that phone number and `Metro@2027`, and immediately update the password.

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

## 6. Enabling HTTPS (Nginx Reverse Proxy + SSL/TLS)

For production HTTPS, place **Nginx** on the Ubuntu host in front of `metro-lms`. Nginx terminates TLS (HTTPS on port `443`), redirects HTTP (`80`) to HTTPS, and proxies requests locally to `127.0.0.1:8000`. Django's `config/settings/production.py` already enforces `SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")` and `USE_X_FORWARDED_HOST = True`.

### Step 1: Install Nginx & Configure SSL Reverse Proxy
```bash
sudo apt-get update && sudo apt-get install -y nginx
```

Create `/etc/nginx/sites-available/metrolms` (replace `lms.cairometro.gov.eg` and certificate paths with your actual domain and certificate files):
```nginx
server {
    listen 80;
    server_name lms.cairometro.gov.eg;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name lms.cairometro.gov.eg;

    ssl_certificate     /etc/ssl/metrolms/fullchain.pem;
    ssl_certificate_key /etc/ssl/metrolms/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ciphers         HIGH:!aNULL:!MD5;

    # Required for large course video uploads (up to 2 GB) & smooth HTTP 206 Range seeking
    client_max_body_size    2150M;
    proxy_read_timeout      600s;
    proxy_send_timeout      600s;
    proxy_request_buffering off;
    proxy_buffering         off;

    location / {
        proxy_pass         http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $http_host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto https;
    }
}
```

> **SSL Certificate Options:**
> - **Internal Corporate Network:** Place the signed certificate chain and private key issued by the organization's Internal CA in `/etc/ssl/metrolms/` (`chmod 600 privkey.pem`).
> - **Public Domain:** Install Certbot (`sudo apt-get install -y certbot python3-certbot-nginx`) and run `sudo certbot --nginx -d lms.cairometro.gov.eg` for automatic issuance and renewal.

Enable the site and reload Nginx:
```bash
sudo ln -sf /etc/nginx/sites-available/metrolms /etc/nginx/sites-enabled/metrolms
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl enable --now nginx && sudo systemctl reload nginx
```

### Step 2: Harden `backend/.env.linux` for HTTPS
Update these keys in `backend/.env.linux`:
```dotenv
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1,172.20.0.10,lms.cairometro.gov.eg
CSRF_TRUSTED_ORIGINS=https://lms.cairometro.gov.eg

SESSION_COOKIE_SECURE=True
CSRF_COOKIE_SECURE=True
SECURE_SSL_REDIRECT=False
SECURE_HSTS_SECONDS=3600
METROLMS_TRUSTED_PROXY_IPS=127.0.0.1,172.20.0.1
```

> Keep `SECURE_SSL_REDIRECT=False` because Nginx already performs the `301` HTTP → HTTPS redirect. After verifying HTTPS works cleanly across all clients, you may ramp `SECURE_HSTS_SECONDS` from `3600` (1 hour) to `31536000` (1 year).

### Step 3: Restrict Port `8000` to Localhost & Open `80`/`443`
Lock `metro-lms` behind Nginx so clients cannot bypass TLS on port `8000`, and update UFW:
```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw delete allow 8000/tcp

cd /srv/MetroLMS
METROLMS_DOCKER_BIND=127.0.0.1:8000 docker compose -f docker-compose.linux.yml up -d
```

> To persist `METROLMS_DOCKER_BIND=127.0.0.1:8000` permanently across upgrades without passing it on the CLI, update the `ports:` entry in `docker-compose.linux.yml` to `- "127.0.0.1:8000:8000"`.

---

## 7. Database Licensing, Connectivity & Relocation

### SQL Server 2019 Edition & Licensing (`MSSQL_PID`)
The `metro-lms-db` container does not prompt for an activation key because `backend/.env.linux` explicitly selects **Microsoft SQL Server Express Edition** (`MSSQL_PID=Express`), which is free, never expires, and is legally permitted for production workloads.

| `MSSQL_PID` Value | Product Key Required? | Production Licensed? | Expiration | Key Limits & Notes |
| --- | --- | --- | --- | --- |
| **`Express`** *(Default)* | No | **Yes (Free)** | Never | Up to **10 GB** per database, **~1.4 GB** buffer pool RAM, up to **4 CPU cores**. Ideal for MetroLMS because all videos and media files live on disk in `/srv/metrolms/media`, leaving only compact relational data in SQL Server. |
| **`Standard`** / **`Enterprise`** / `XXXXX-XXXXX-XXXXX-XXXXX-XXXXX` | Paid license (Volume Licensing or 25-char Product Key) | **Yes (Paid)** | Never | Unlocks higher RAM, CPU, and database size limits under an active Microsoft commercial license. |
| **`Developer`** *(Docker image default if `MSSQL_PID` is omitted)* | No | **No** (Dev/Test only) | Never | Full Enterprise features, but **prohibited in production** by Microsoft license terms. |
| **`Evaluation`** | No | **No** (Trial only) | **180 days** | **Do not use in production** — the database engine shuts down after 180 days. |

To upgrade to a paid corporate SQL Server license later with zero data loss, update `MSSQL_PID` in `backend/.env.linux` (either to `Standard`, `Enterprise`, or your 25-character Product Key) and recreate the container:
```bash
cd /srv/MetroLMS
docker compose -f docker-compose.linux.yml up -d
```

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

## 8. Persistent Operations, Reboots & Upgrades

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

## 9. Backup, Restore & Maintenance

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

## 10. Troubleshooting

| Symptom | Likely Cause | Resolution |
| --- | --- | --- |
| `ImproperlyConfigured: DJANGO_SECRET_KEY ...` | Default or short secret key in `backend/.env.linux` | Generate a >=50-char random key and restart: `docker compose -f docker-compose.linux.yml up -d` |
| `DisallowedHost` or HTTP 403 CSRF error on login | Missing domain/IP or wrong scheme (`http` vs `https`) in `backend/.env.linux` | Add the exact browser origin to `DJANGO_ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS`, then run `docker compose -f docker-compose.linux.yml up -d` |
| Login succeeds then immediately redirects back to `/login` | `SESSION_COOKIE_SECURE=True` while accessing over plain `http://`, or missing `X-Forwarded-Proto https` in Nginx | Set `SESSION_COOKIE_SECURE=False` & `CSRF_COOKIE_SECURE=False` for HTTP LAN, or verify `proxy_set_header X-Forwarded-Proto https;` in Nginx |
| Large video upload fails with `413 Request Entity Too Large` | Default Nginx upload limit (`1 MB`) | Set `client_max_body_size 2150M;` and `proxy_request_buffering off;` in Nginx and reload |
| `metro-lms-db` exits immediately on startup | `SA_PASSWORD` does not meet SQL Server complexity rules or host has <2 GB free RAM | Check `docker logs metro-lms-db`; set an 8+ char password with upper/lower/digit/symbol in both `DB_PASSWORD` and `SA_PASSWORD` |
| `network lms_network ... already exists` | A manually created `lms_network` exists outside Compose | Run `docker network rm lms_network` once (after stopping old containers) or mark `external: true` in `docker-compose.linux.yml` |
| View live logs for any service | Diagnostics | `docker logs -f metro-lms`, `docker logs -f metro-lms-db`, or `sudo tail -f /var/log/nginx/error.log` |
