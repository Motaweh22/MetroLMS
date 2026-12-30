#!/bin/sh
set -eu

echo "[metrolms] Starting MetroLMS Linux container..."

# 1. Wait for SQL Server to accept connections and ensure target database exists
python - <<'PY'
import os
import sys
import time
import pyodbc

host = os.environ.get("DB_HOST", "172.20.0.20").strip()
port = os.environ.get("DB_PORT", "1433").strip() or "1433"
user = os.environ.get("DB_USER", "sa").strip()
password = os.environ.get("DB_PASSWORD", "")
db_name = os.environ.get("DB_NAME", "MetroLMS").strip() or "MetroLMS"
driver = os.environ.get("DB_ODBC_DRIVER", "ODBC Driver 18 for SQL Server").strip()
trust_cert = os.environ.get("DB_TRUST_SERVER_CERTIFICATE", "True").strip().lower() in ("1", "true", "yes", "on")
auto_create_db = os.environ.get("METROLMS_AUTO_CREATE_DB", "True").strip().lower() not in ("0", "false", "no", "off")
max_wait_seconds = int(os.environ.get("METROLMS_DB_WAIT_SECONDS", "120"))

conn_str = (
    f"DRIVER={{{driver}}};"
    f"SERVER={host},{port};"
    f"DATABASE=master;"
    f"UID={user};"
    f"PWD={password};"
    f"Encrypt=yes;"
    f"TrustServerCertificate={'yes' if trust_cert else 'no'};"
    f"Connection Timeout=5;"
)

deadline = time.time() + max_wait_seconds
last_err = None
conn = None
attempt = 0

while time.time() < deadline:
    attempt += 1
    try:
        conn = pyodbc.connect(conn_str, autocommit=True)
        break
    except Exception as exc:
        last_err = exc
        print(f"[metrolms] Waiting for SQL Server at {host}:{port} (attempt {attempt})...", flush=True)
        time.sleep(3)

if conn is None:
    print(f"[metrolms] ERROR: Could not connect to SQL Server at {host}:{port}: {last_err}", file=sys.stderr, flush=True)
    sys.exit(1)

try:
    cursor = conn.cursor()
    if auto_create_db:
        safe_ident = db_name.replace("]", "]]")
        cursor.execute("SELECT DB_ID(?)", (db_name,))
        row = cursor.fetchone()
        if row is None or row[0] is None:
            print(f"[metrolms] Creating database [{safe_ident}]...", flush=True)
            cursor.execute(f"CREATE DATABASE [{safe_ident}]")
            print(f"[metrolms] Database [{safe_ident}] created successfully.", flush=True)
        else:
            print(f"[metrolms] Database [{safe_ident}] is ready (db_id={row[0]}).", flush=True)
    else:
        cursor.execute("SELECT 1")
        print(f"[metrolms] Connected to SQL Server at {host}:{port}.", flush=True)
finally:
    conn.close()
PY

# 2. Django system check
python manage.py check --settings=config.settings.production

# 3. Apply pending migrations (unless disabled)
if [ "${METROLMS_RUN_MIGRATIONS_ON_START:-True}" != "False" ]; then
    python manage.py migrate --noinput --settings=config.settings.production
fi

# 4. Sync new employees from bundled Excel sheet (idempotent by national_id)
if [ "${METROLMS_AUTO_IMPORT_WORKFORCE:-True}" != "False" ]; then
    python manage.py import_workforce_sync --settings=config.settings.production
fi

# 5. Start Waitress WSGI server (single-process multi-threaded)
exec waitress-serve \
    --host=0.0.0.0 \
    --port=8000 \
    --threads="${WAITRESS_THREADS:-16}" \
    --connection-limit=256 \
    --backlog=2048 \
    --max-request-body-size=2254857830 \
    --channel-timeout=600 \
    --ident=MetroLMS \
    config.wsgi:application
