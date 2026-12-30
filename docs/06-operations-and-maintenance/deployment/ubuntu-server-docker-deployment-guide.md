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

### Step 6: Verify First-Boot Initialization

Follow the startup logs:
```bash
docker logs -f metro-lms
```

On a brand-new database, `linux-entrypoint.sh` automatically performs all initialization steps in order:
1. Waits for `metro-lms-db` (`172.20.0.20:1433`) to pass its healthcheck and accept ODBC connections.
2. Creates the `MetroLMS` database if it does not yet exist.
3. Runs `python manage.py check --settings=config.settings.production`.
4. Applies all Django migrations (including the 6 canonical `RolePolicy` rows, official sectors and general departments, and the 7 hierarchical leadership titles).
5. Runs `import_workforce_sync` to import employees, department/job links, and historical training records from the bundled `/app/data/MetroLMS_Platform_Import_Ready.xlsx` (idempotent by `national_id` — subsequent restarts take only a few seconds and never duplicate records).
6. Starts Waitress on `http://0.0.0.0:8000`.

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

## 4. Initial Administrator Promotion & First Login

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

## 5. Persistent Configuration, Reboots & Upgrades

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

## 6. Backup, Restore & Maintenance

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

## 7. Troubleshooting

| Symptom | Likely Cause | Resolution |
| --- | --- | --- |
| `ImproperlyConfigured: DJANGO_SECRET_KEY ...` | Default or short secret key in `backend/.env.linux` | Generate a >=50-char random key and restart: `docker compose -f docker-compose.linux.yml up -d` |
| `DisallowedHost` or HTTP 403 CSRF error on login | Missing server IP/origin in `backend/.env.linux` | Add the exact browser URL to `DJANGO_ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS`, then run `docker compose -f docker-compose.linux.yml up -d` |
| Login succeeds then immediately redirects back to `/login` | `SESSION_COOKIE_SECURE=True` while accessing over plain `http://` | Set `SESSION_COOKIE_SECURE=False` and `CSRF_COOKIE_SECURE=False` for HTTP LAN, or serve over HTTPS |
| `metro-lms-db` exits immediately on startup | `SA_PASSWORD` does not meet SQL Server complexity rules or host has <2 GB free RAM | Check `docker logs metro-lms-db`; set an 8+ char password with upper/lower/digit/symbol in both `DB_PASSWORD` and `SA_PASSWORD` |
| `network lms_network ... already exists` | A manually created `lms_network` exists outside Compose | Run `docker network rm lms_network` once (after stopping old containers) and re-run `docker compose -f docker-compose.linux.yml up -d` |
| View live logs for either service | Diagnostics | `docker logs -f metro-lms` or `docker logs -f metro-lms-db` |
