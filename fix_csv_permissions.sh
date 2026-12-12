cat <<'EOF' > fix_csv_permissions.sh
#!/usr/bin/env bash
set -euo pipefail

echo "=== Weather CSV Permissions & Export Helper ==="
echo "(Press Enter to keep the default value shown in brackets)"
echo

read -r -p "Compose project directory [/root/weather-app/weather-data-platform]: " PROJECT_DIR
PROJECT_DIR="${PROJECT_DIR:-/root/weather-app/weather-data-platform}"

read -r -p "Compose file name [docker-compose.yml]: " COMPOSE_FILE
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"

read -r -p "Env file name (leave empty if none) [.env.prod]: " ENV_FILE
ENV_FILE="${ENV_FILE:-.env.prod}"

read -r -p "Worker service name [worker]: " WORKER_SERVICE
WORKER_SERVICE="${WORKER_SERVICE:-worker}"

read -r -p "Container CSV path [/data/csv_exports]: " CONTAINER_CSV_DIR
CONTAINER_CSV_DIR="${CONTAINER_CSV_DIR:-/data/csv_exports}"
CONTAINER_CSV_DIR="${CONTAINER_CSV_DIR%/}"

if [[ ! -d "$PROJECT_DIR" ]]; then
  echo "[ERROR] Directory not found: $PROJECT_DIR"
  exit 1
fi

cd "$PROJECT_DIR"

if [[ ! -f "$COMPOSE_FILE" ]]; then
  echo "[ERROR] Compose file not found: $PROJECT_DIR/$COMPOSE_FILE"
  exit 1
fi

COMPOSE_ARGS=(-f "$COMPOSE_FILE")
if [[ -n "$ENV_FILE" ]]; then
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "[ERROR] Env file not found: $PROJECT_DIR/$ENV_FILE"
    exit 1
  fi
  COMPOSE_ARGS+=(--env-file "$ENV_FILE")
fi

WORKER_CID="$(docker compose "${COMPOSE_ARGS[@]}" ps -q "$WORKER_SERVICE" | head -n 1)"
if [[ -z "$WORKER_CID" ]]; then
  echo "[ERROR] No running container found for service '$WORKER_SERVICE'."
  docker compose "${COMPOSE_ARGS[@]}" ps
  exit 1
fi

DETECTED_CSV_DIR="$(docker inspect -f "{{range .Mounts}}{{if eq .Destination \"${CONTAINER_CSV_DIR}\"}}{{.Source}}{{end}}{{end}}" "$WORKER_CID")"

if [[ -n "$DETECTED_CSV_DIR" ]]; then
  read -r -p "Host CSV directory (auto-detected) [${DETECTED_CSV_DIR}]: " HOST_CSV_DIR
  HOST_CSV_DIR="${HOST_CSV_DIR:-$DETECTED_CSV_DIR}"
else
  echo "[WARN] Could not auto-detect a mount for '${CONTAINER_CSV_DIR}' on service '${WORKER_SERVICE}'."
  read -r -p "Enter host CSV directory manually: " HOST_CSV_DIR
fi

HOST_CSV_DIR="${HOST_CSV_DIR%/}"

case "$HOST_CSV_DIR" in
  ""|"/"|"/root"|"/home"|"/var"|"/etc"|"/usr"|"/opt"|"/data")
    echo "[ERROR] Refusing to chown unsafe path: '${HOST_CSV_DIR}'"
    exit 1
    ;;
esac

DJANGO_UID="$(docker exec "$WORKER_CID" id -u)"
DJANGO_GID="$(docker exec "$WORKER_CID" id -g)"

echo
echo "Summary:"
echo "  Project dir     : $PROJECT_DIR"
echo "  Worker container: $WORKER_CID"
echo "  Host CSV dir    : $HOST_CSV_DIR"
echo "  Container dir   : $CONTAINER_CSV_DIR"
echo "  Container UID:GID: ${DJANGO_UID}:${DJANGO_GID}"
echo

read -r -p "Apply chown ${DJANGO_UID}:${DJANGO_GID} and chmod 775 to '${HOST_CSV_DIR}'? [Y/n]: " CONFIRM
if [[ "$CONFIRM" == "n" || "$CONFIRM" == "N" ]]; then
  echo "Aborted."
  exit 0
fi

mkdir -p "$HOST_CSV_DIR"
chown -R "${DJANGO_UID}:${DJANGO_GID}" "$HOST_CSV_DIR"
chmod 775 "$HOST_CSV_DIR"
echo "[OK] Ownership and permissions updated."

if command -v getenforce >/dev/null 2>&1; then
  SELINUX_MODE="$(getenforce 2>/dev/null || true)"
  echo "SELinux mode: ${SELINUX_MODE}"
  if [[ "$SELINUX_MODE" == "Enforcing" ]]; then
    echo "[WARN] SELinux is Enforcing. Ensure your volume mount in $COMPOSE_FILE ends with ':z'."
    read -r -p "Also apply SELinux label (chcon -Rt container_file_t) to '${HOST_CSV_DIR}' now? [Y/n]: " APPLY_CHCON
    if [[ "$APPLY_CHCON" != "n" && "$APPLY_CHCON" != "N" ]]; then
      chcon -Rt container_file_t "$HOST_CSV_DIR"
      echo "[OK] SELinux context updated."
    fi
  fi
fi

echo
echo "Testing write permission inside '${WORKER_SERVICE}'..."
if docker exec "$WORKER_CID" sh -c "touch '${CONTAINER_CSV_DIR}/.write_test' && rm -f '${CONTAINER_CSV_DIR}/.write_test'"; then
  echo "[OK] Worker can write to '${CONTAINER_CSV_DIR}'."
else
  echo "[ERROR] Worker still cannot write to '${CONTAINER_CSV_DIR}'."
  echo "        Check mount path in $COMPOSE_FILE and SELinux ':z' flag."
  exit 1
fi

echo
read -r -p "Run export now? Enter dates (e.g. 2026-11-12 2026-12-12), '24h', or Enter to skip: " EXPORT_CHOICE
if [[ "$EXPORT_CHOICE" == "24h" ]]; then
  docker exec "$WORKER_CID" python manage.py export_ospm_csv --hours 24
elif [[ -n "$EXPORT_CHOICE" ]]; then
  # shellcheck disable=SC2086
  docker exec "$WORKER_CID" python manage.py export_ospm_csv --dates $EXPORT_CHOICE
fi

echo
echo "Current contents of ${HOST_CSV_DIR}:"
ls -la "$HOST_CSV_DIR"
EOF
chmod +x fix_csv_permissions.sh