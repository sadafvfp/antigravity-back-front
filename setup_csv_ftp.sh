#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Interactive vsftpd Setup Script for Rocky Linux 8/9 (CSV Station Exports)
# ==============================================================================

if [[ "${EUID}" -ne 0 ]]; then
  echo "Error: Please run this script as root (e.g., sudo ./setup_csv_ftp.sh)."
  exit 1
fi

DETECTED_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"

echo "================================================================"
echo "  Rocky Linux FTP (vsftpd) Setup for CSV Station Exports"
echo "================================================================"
echo ""

# --- 1. CSV Directory ---
echo "HINT [1/6]: Enter the absolute Linux host path to your CSV exports folder"
echo "            (the folder containing station subfolders like 137/, 142/, etc.)."
echo "            Avoid placing it under /root. Example: /srv/weather/csv_exports"
while true; do
  read -r -p "CSV folder path [/srv/weather/csv_exports]: " CSV_DIR
  CSV_DIR="${CSV_DIR:-/srv/weather/csv_exports}"
  CSV_DIR="${CSV_DIR%/}"
  if [[ -z "${CSV_DIR}" || "${CSV_DIR}" != /* || "${CSV_DIR}" == "/" ]]; then
    echo "  -> Please enter a valid absolute path (not '/')."
    continue
  fi
  if [[ "${CSV_DIR}" == /root || "${CSV_DIR}" == /root/* ]]; then
    echo "  -> Warning: Putting FTP folders inside /root usually breaks non-root access."
    read -r -p "     Are you sure you want to use ${CSV_DIR}? [y/N]: " confirm_root
    [[ "${confirm_root,,}" == "y" ]] || continue
  fi
  break
done
echo ""

# --- 2. FTP Username ---
echo "HINT [2/6]: Dedicated FTP-only Linux username (SSH login will be disabled)."
echo "            Lowercase letters, digits, '_' or '-'. Example: csvftp"
while true; do
  read -r -p "FTP username [csvftp]: " FTP_USER
  FTP_USER="${FTP_USER:-csvftp}"
  if [[ ! "${FTP_USER}" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]]; then
    echo "  -> Invalid username. Use lowercase letters, numbers, '_' or '-'."
    continue
  fi
  if [[ "${FTP_USER}" == "root" ]]; then
    echo "  -> Do not use 'root' for FTP. Choose a dedicated username."
    continue
  fi
  break
done
echo ""

# --- 3. FTP Password ---
echo "HINT [3/6]: Set a strong password for '${FTP_USER}'."
echo "            Characters will not be shown while typing."
while true; do
  read -r -s -p "FTP password: " FTP_PASS
  echo ""
  if [[ -z "${FTP_PASS}" ]]; then
    echo "  -> Password cannot be empty."
    continue
  fi
  read -r -s -p "Confirm FTP password: " FTP_PASS_CONFIRM
  echo ""
  if [[ "${FTP_PASS}" != "${FTP_PASS_CONFIRM}" ]]; then
    echo "  -> Passwords do not match. Try again."
    continue
  fi
  break
done
echo ""

# --- 4. Passive Port Range ---
echo "HINT [4/6]: Passive TCP port range used for file transfers & directory listing."
echo "            Default 40000-40100 works well for most deployments."
while true; do
  read -r -p "Passive min port [40000]: " PASV_MIN
  PASV_MIN="${PASV_MIN:-40000}"
  read -r -p "Passive max port [40100]: " PASV_MAX
  PASV_MAX="${PASV_MAX:-40100}"
  if [[ "${PASV_MIN}" =~ ^[0-9]+$ && "${PASV_MAX}" =~ ^[0-9]+$ ]] \
     && (( PASV_MIN >= 1024 && PASV_MAX <= 65535 && PASV_MIN < PASV_MAX )); then
    break
  fi
  echo "  -> Enter valid port numbers (1024 <= min < max <= 65535)."
done
echo ""

# --- 5. Public / NAT IP (pasv_address) ---
echo "HINT [5/6]: If this server is behind NAT, a router, or a cloud firewall,"
echo "            enter the PUBLIC IP or domain that clients connect to."
echo "            If clients connect directly on the same LAN (e.g. ${DETECTED_IP:-your LAN IP}),"
echo "            you can just press Enter to leave this blank."
read -r -p "External IP or domain for passive mode [blank = auto]: " PASV_ADDRESS
echo ""

# --- 6. Enable FTPS (TLS Encryption) ---
echo "HINT [6/6]: Enable FTPS (FTP over TLS)? Recommended to encrypt passwords and files."
echo "            Choose 'y' if using FileZilla/WinSCP/modern clients."
echo "            Choose 'n' only if an older client/script requires plain unencrypted FTP."
read -r -p "Enable FTPS (TLS)? [y/N]: " ENABLE_TLS_INPUT
ENABLE_TLS="no"
if [[ "${ENABLE_TLS_INPUT,,}" == "y" || "${ENABLE_TLS_INPUT,,}" == "yes" ]]; then
  ENABLE_TLS="yes"
fi
echo ""

# --- Confirmation Summary ---
echo "================================================================"
echo "  Configuration Summary"
echo "================================================================"
echo "  CSV Folder     : ${CSV_DIR}"
echo "  FTP User       : ${FTP_USER} (FTP-only, no SSH)"
echo "  Passive Ports  : ${PASV_MIN}-${PASV_MAX}/tcp"
echo "  Passive Addr   : ${PASV_ADDRESS:-<auto>}"
echo "  FTPS (TLS)     : ${ENABLE_TLS}"
echo "================================================================"
read -r -p "Proceed with installation and configuration? [y/N]: " CONFIRM
if [[ "${CONFIRM,,}" != "y" && "${CONFIRM,,}" != "yes" ]]; then
  echo "Aborted."
  exit 0
fi

# --- Step 1: Install packages ---
echo ""
echo "[1/7] Installing packages (vsftpd, acl${ENABLE_TLS:+, openssl})..."
PKGS=(vsftpd acl)
if [[ "${ENABLE_TLS}" == "yes" ]]; then
  PKGS+=(openssl)
fi
dnf install -y "${PKGS[@]}"

# --- Step 2: Prepare directory and FTP user ---
echo "[2/7] Creating/updating FTP user '${FTP_USER}' and directory '${CSV_DIR}'..."
mkdir -p "${CSV_DIR}"

if id -u "${FTP_USER}" >/dev/null 2>&1; then
  echo "  -> User '${FTP_USER}' already exists; updating home directory and shell..."
  usermod -d "${CSV_DIR}" -s /sbin/nologin "${FTP_USER}"
else
  useradd -M -d "${CSV_DIR}" -s /sbin/nologin "${FTP_USER}"
fi

printf '%s:%s\n' "${FTP_USER}" "${FTP_PASS}" | chpasswd
unset FTP_PASS FTP_PASS_CONFIRM

if ! grep -qx '/sbin/nologin' /etc/shells; then
  echo '/sbin/nologin' >> /etc/shells
fi

# --- Step 3: Set POSIX ACLs & parent directory traversal ---
echo "[3/7] Configuring full permissions (POSIX ACLs for current & future files)..."
# Ensure FTP user can traverse parent directories up to CSV_DIR
parent_dir="$(dirname "${CSV_DIR}")"
while [[ "${parent_dir}" != "/" && "${parent_dir}" != "." ]]; do
  if ! runuser -u "${FTP_USER}" -- test -x "${parent_dir}" 2>/dev/null; then
    chmod o+x "${parent_dir}"
  fi
  parent_dir="$(dirname "${parent_dir}")"
done

setfacl -R -m "u:${FTP_USER}:rwx" "${CSV_DIR}"
setfacl -R -d -m "u:${FTP_USER}:rwx" "${CSV_DIR}"

# --- Step 4: Configure vsftpd ---
echo "[4/7] Writing /etc/vsftpd/vsftpd.conf..."
BACKUP_TS="$(date +%Y%m%d_%H%M%S)"
if [[ -f /etc/vsftpd/vsftpd.conf ]]; then
  cp /etc/vsftpd/vsftpd.conf "/etc/vsftpd/vsftpd.conf.bak.${BACKUP_TS}"
fi

ALLOWED_USERS_FILE="/etc/vsftpd/allowed_users"
touch "${ALLOWED_USERS_FILE}"
if ! grep -qx "${FTP_USER}" "${ALLOWED_USERS_FILE}"; then
  echo "${FTP_USER}" >> "${ALLOWED_USERS_FILE}"
fi
chmod 600 "${ALLOWED_USERS_FILE}"

{
  cat <<EOF
# Generated by setup_csv_ftp.sh on ${BACKUP_TS}
anonymous_enable=NO
local_enable=YES

# Full access (read, upload, edit, rename, delete, mkdir)
write_enable=YES
local_umask=002

# Lock user strictly inside their home directory (${CSV_DIR})
chroot_local_user=YES
allow_writeable_chroot=YES

# Allow ONLY users explicitly listed in ${ALLOWED_USERS_FILE}
userlist_enable=YES
userlist_deny=NO
userlist_file=${ALLOWED_USERS_FILE}

# Passive mode
pasv_enable=YES
pasv_min_port=${PASV_MIN}
pasv_max_port=${PASV_MAX}
EOF

  if [[ -n "${PASV_ADDRESS}" ]]; then
    echo "pasv_address=${PASV_ADDRESS}"
    if [[ ! "${PASV_ADDRESS}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
      echo "pasv_addr_resolve=YES"
    fi
  fi

  cat <<EOF

# Logging & standalone IPv4 listener
dirmessage_enable=YES
xferlog_enable=YES
xferlog_std_format=YES
connect_from_port_20=YES
listen=YES
listen_ipv6=NO
pam_service_name=vsftpd
EOF

  if [[ "${ENABLE_TLS}" == "yes" ]]; then
    CERT_KEY="/etc/pki/tls/private/vsftpd.key"
    CERT_CRT="/etc/pki/tls/certs/vsftpd.crt"
    CERT_CN="${PASV_ADDRESS:-${DETECTED_IP:-localhost}}"
    if [[ ! -f "${CERT_KEY}" || ! -f "${CERT_CRT}" ]]; then
      echo "  -> Generating self-signed TLS certificate (CN=${CERT_CN})..." >&2
      openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
        -keyout "${CERT_KEY}" \
        -out "${CERT_CRT}" \
        -subj "/CN=${CERT_CN}" >/dev/null 2>&1
      chmod 600 "${CERT_KEY}"
      chmod 644 "${CERT_CRT}"
    fi
    cat <<EOF

# FTPS (Explicit TLS)
ssl_enable=YES
rsa_cert_file=${CERT_CRT}
rsa_private_key_file=${CERT_KEY}
force_local_logins_ssl=YES
force_local_data_ssl=YES
allow_anon_ssl=NO
require_ssl_reuse=NO
ssl_tlsv1_2=YES
EOF
  fi
} > /etc/vsftpd/vsftpd.conf

# --- Step 5: Configure SELinux ---
echo "[5/7] Configuring SELinux..."
if command -v getenforce >/dev/null 2>&1 && [[ "$(getenforce)" != "Disabled" ]]; then
  setsebool -P ftpd_full_access on
  echo "  -> SELinux boolean ftpd_full_access enabled."
else
  echo "  -> SELinux is disabled or unavailable; skipping."
fi

# --- Step 6: Configure firewalld ---
echo "[6/7] Configuring firewalld..."
if command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld; then
  firewall-cmd --permanent --add-service=ftp >/dev/null
  firewall-cmd --permanent --add-port="${PASV_MIN}-${PASV_MAX}/tcp" >/dev/null
  firewall-cmd --reload >/dev/null
  echo "  -> Opened FTP (21/tcp) and passive ports (${PASV_MIN}-${PASV_MAX}/tcp)."
else
  echo "  -> firewalld is not active; make sure TCP 21 and ${PASV_MIN}-${PASV_MAX} are open in your firewall."
fi

# --- Step 7: Start & verify vsftpd ---
echo "[7/7] Enabling and restarting vsftpd..."
systemctl enable vsftpd >/dev/null
systemctl restart vsftpd

HOST_DISPLAY="${PASV_ADDRESS:-${DETECTED_IP:-<SERVER_IP>}}"
echo ""
echo "================================================================"
echo "  FTP Setup Complete!"
echo "================================================================"
echo "  Status         : $(systemctl is-active vsftpd)"
echo "  Host           : ${HOST_DISPLAY}"
echo "  Port           : 21"
echo "  Username       : ${FTP_USER}"
echo "  Root Folder    : ${CSV_DIR}"
echo "  Mode           : Passive (${PASV_MIN}-${PASV_MAX}/tcp)"
if [[ "${ENABLE_TLS}" == "yes" ]]; then
  echo "  Encryption     : Explicit FTP over TLS (FTPS)"
  echo "  Quick test     : curl -k --ssl-reqd -u ${FTP_USER} ftp://${HOST_DISPLAY}/"
else
  echo "  Encryption     : Plain FTP (no TLS)"
  echo "  Quick test     : curl -u ${FTP_USER} ftp://${HOST_DISPLAY}/"
fi
echo ""
echo "  Reminders:"
echo "  - If behind a router/cloud firewall, also open TCP 21 and ${PASV_MIN}-${PASV_MAX}."
echo "  - Mount ${CSV_DIR} into your backend api & worker Docker containers."
echo "  - Advise FTP users not to delete the hidden '.locks' folder."
echo "================================================================"