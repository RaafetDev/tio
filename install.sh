#!/usr/bin/env bash
# ==========================================================
#  👹 RDev LABS — Ubuntu VPS on Daytona (Single-File Edition)
#  Install:  bash <(curl -sSL https://raw.githubusercontent.com/RaafetDev/tio/refs/heads/main/install.sh)
#  After install, manage everything with the "ub" command.
# ==========================================================
set -u

# ---------- CONFIG (override via environment if you want) ----------
RAW_URL="https://raw.githubusercontent.com/RaafetDev/tio/refs/heads/main/install.sh"   # <-- your GitHub raw URL
UB_DIR="${UB_DIR:-$HOME/.ub}"
VM_DISK="$UB_DIR/ubuntu.qcow2"
SEED_IMG="$UB_DIR/seed.img"
USER_DATA="$UB_DIR/user-data"
ENV_FILE="$UB_DIR/ub.env"
PID_FILE="$UB_DIR/qemu.pid"
LOG_FILE="$UB_DIR/qemu.log"
HOST_PORT="${UB_HOST_PORT:-2222}"
GUEST_PORT="${UB_GUEST_PORT:-22}"
IMG_URL="https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img"  # Ubuntu 24.04 LTS (latest)

# ---------- COLORS ----------
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; PURPLE='\033[0;35m'; CYAN='\033[0;36m'; NC='\033[0m'

if [ "$(id -u)" -eq 0 ]; then SUDO=""; else SUDO="sudo"; fi

# ==========================================================
#  HELPERS
# ==========================================================
load_env() { [ -f "$ENV_FILE" ] && . "$ENV_FILE"; }

save_env() {
  cat > "$ENV_FILE" <<EOF
RAM_GB=${RAM_GB:-4}
CPU_CORES=${CPU_CORES:-2}
DISK_ADD=${DISK_ADD:-20}
USER_NAME=${USER_NAME:-ubuntu}
USER_PASS=${USER_PASS:-1234}
EOF
}

banner() {
  echo -e "${RED}==========================================================${NC}"
  echo -e "${WHITE:-}          👹 RDev LABS — UBUNTU VPS MANAGER 👹${NC}"
  echo -e "${RED}==========================================================${NC}"
}

is_running() {
  [ -f "$PID_FILE" ] || return 1
  kill -0 "$(cat "$PID_FILE" 2>/dev/null)" 2>/dev/null
}

wait_for_ssh() {
  local tries=0 max=120
  echo -ne "${YELLOW}⏳ Waiting for VM SSH on port ${HOST_PORT}...${NC}"
  while [ $tries -lt $max ]; do
    if (exec 3<>"/dev/tcp/127.0.0.1/$HOST_PORT") 2>/dev/null; then
      exec 3>&- 3<&-
      echo -e " ${GREEN}READY!${NC}"
      return 0
    fi
    sleep 2; tries=$((tries+1))
    echo -n "."
  done
  echo -e "\n${RED}❌ Timed out. Check log: $LOG_FILE${NC}"
  return 1
}

attach() {
  load_env
  echo -e "${GREEN}🔗 Switching terminal into Ubuntu VM...${NC}"
  exec ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    -p "$HOST_PORT" "${USER_NAME:-ubuntu}@localhost"
}

# ==========================================================
#  CORE: START VM (background — survives tab reload / disconnect)
# ==========================================================
start_vm() {
  load_env
  if is_running; then
    echo -e "${GREEN}✅ Ubuntu VM already running (pid $(cat "$PID_FILE")).${NC}"
    return 0
  fi
  if [ ! -f "$VM_DISK" ] || [ ! -f "$SEED_IMG" ]; then
    echo -e "${RED}❌ No Ubuntu installed yet. Run: ${CYAN}ub init${NC}"
    return 1
  fi
  echo -e "${YELLOW}🚀 Booting Ubuntu VM in background...${NC}"
  nohup qemu-system-x86_64 \
      -hda "$VM_DISK" \
      -m "${RAM_GB:-4}G" \
      -smp "${CPU_CORES:-2}" \
      -drive file="$SEED_IMG",format=raw \
      -nographic \
      -netdev user,id=net0,hostfwd=tcp::${HOST_PORT}-:${GUEST_PORT} \
      -device e1000,netdev=net0 \
      > "$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  disown
  wait_for_ssh
  echo -e "${GREEN}✅ VM up. Log: $LOG_FILE${NC}"
}

stop_vm() {
  if is_running; then
    echo -e "${YELLOW}🛑 Stopping VM...${NC}"
    kill "$(cat "$PID_FILE")" 2>/dev/null
    sleep 2
    kill -9 "$(cat "$PID_FILE")" 2>/dev/null
  fi
  rm -f "$PID_FILE"
  echo -e "${GREEN}✅ Stopped.${NC}"
}

# ==========================================================
#  ub init — install deps + download Ubuntu 24.04 (if needed), then boot
# ==========================================================
cmd_init() {
  banner
  load_env
  if [ -f "$VM_DISK" ]; then
    echo -e "${GREEN}✅ Ubuntu 24.04 image already installed at $VM_DISK${NC}"
    start_vm
    return
  fi

  echo -e "${CYAN}📦 First run: updating sandbox apt + installing QEMU stack...${NC}"
  $SUDO apt-get update -y
  $SUDO apt-get upgrade -y
  $SUDO apt-get install -y qemu-system-x86 qemu-utils cloud-image-utils wget curl

  mkdir -p "$UB_DIR"

  echo -ne "${BLUE}🔹 RAM GB (default 4): ${NC}";      read RAM_GB;      RAM_GB=${RAM_GB:-4}
  echo -ne "${BLUE}🔹 CPU cores (default 2): ${NC}";  read CPU_CORES;   CPU_CORES=${CPU_CORES:-2}
  echo -ne "${BLUE}🔹 Extra disk GB (default 20): ${NC}"; read DISK_ADD; DISK_ADD=${DISK_ADD:-20}
  echo -ne "${BLUE}🔹 Username (default ubuntu): ${NC}";   read USER_NAME;  USER_NAME=${USER_NAME:-ubuntu}
  echo -ne "${BLUE}🔹 Password (default 1234): ${NC}";     read USER_PASS;  USER_PASS=${USER_PASS:-1234}
  save_env

  echo -e "${YELLOW}📥 Downloading Ubuntu 24.04 (Noble) cloud image...${NC}"
  wget -q --show-progress "$IMG_URL" -O "$VM_DISK"
  chmod 666 "$VM_DISK" 2>/dev/null || true

  echo -e "${YELLOW}⚙️  Building cloud-init seed (user: $USER_NAME)...${NC}"
  cat > "$USER_DATA" <<EOF
#cloud-config
ssh_pwauth: True
chpasswd:
  list: |
    ${USER_NAME}:${USER_PASS}
  expire: False
EOF
  cloud-localds "$SEED_IMG" "$USER_DATA"

  echo -e "${YELLOW}💽 Expanding disk +${DISK_ADD}G (one-time)...${NC}"
  qemu-img resize "$VM_DISK" +${DISK_ADD}G

  start_vm
  print_access
}

# ==========================================================
#  ub start — if running: switch terminal in. else boot, then switch.
# ==========================================================
cmd_start() {
  banner
  load_env
  if ! is_running; then
    if [ ! -f "$VM_DISK" ]; then
      echo -e "${RED}❌ No Ubuntu installed. Run: ${CYAN}ub init${NC}"; return 1
    fi
    start_vm || return 1
  fi
  print_access
  attach
}

# ==========================================================
#  ub install — wipe & fresh install
# ==========================================================
cmd_install() {
  banner
  echo -e "${RED}⚠️  This will DELETE the existing VM and reinstall fresh.${NC}"
  echo -ne "${YELLOW}Continue? [y/N]: ${NC}"; read a
  [ "$a" = "y" ] || [ "$a" = "Y" ] || { echo "Aborted."; return 0; }
  stop_vm
  rm -f "$VM_DISK" "$SEED_IMG" "$USER_DATA" "$ENV_FILE" "$LOG_FILE"
  echo -e "${GREEN}🧹 Cleaned. Starting fresh install...${NC}"
  cmd_init
}

# ==========================================================
#  ub setboot / rmboot — auto-start VM when sandbox boots/reboots
# ==========================================================
BOOT_MARK_BEGIN="# >>> ub autostart >>>"
BOOT_MARK_END="# <<< ub autostart <<<"

cmd_setboot() {
  touch "$HOME/.bashrc"
  if grep -q "$BOOT_MARK_BEGIN" "$HOME/.bashrc"; then
    echo -e "${YELLOW}Autostart already configured.${NC}"; return 0
  fi
  cat >> "$HOME/.bashrc" <<EOF
$BOOT_MARK_BEGIN
# Auto-start Ubuntu VPS when sandbox shell opens
if [ -x "$UB_DIR/ub" ]; then
  "$UB_DIR/ub" boot >/dev/null 2>&1 &
fi
$BOOT_MARK_END
EOF
  echo -e "${GREEN}✅ Autostart ON — Ubuntu VM will boot when sandbox starts/reboots.${NC}"
}

cmd_rmboot() {
  if [ -f "$HOME/.bashrc" ]; then
    sed -i "/$BOOT_MARK_BEGIN/,/$BOOT_MARK_END/d" "$HOME/.bashrc"
  fi
  echo -e "${GREEN}✅ Autostart OFF.${NC}"
}

# internal: quiet start used by the boot hook (no attach)
cmd_boot() {
  load_env
  if [ -f "$VM_DISK" ] && ! is_running; then
    start_vm >/dev/null 2>&1
  fi
}

# ==========================================================
#  ub clear — stop VM + delete all VM data (keeps the "ub" tool)
# ==========================================================
cmd_clear() {
  banner
  echo -e "${RED}⚠️  This stops the VM and DELETES all Ubuntu data.${NC}"
  echo -ne "${YELLOW}Continue? [y/N]: ${NC}"; read a
  [ "$a" = "y" ] || [ "$a" = "Y" ] || { echo "Aborted."; return 0; }
  stop_vm
  rm -f "$VM_DISK" "$SEED_IMG" "$USER_DATA" "$ENV_FILE" "$LOG_FILE"
  echo -e "${GREEN}🧹 Cleared. VM data removed (ub command kept).${NC}"
}

print_access() {
  load_env
  echo -e "${RED}----------------------------------------------------------${NC}"
  echo -e "${WHITE}👤 User : ${CYAN}${USER_NAME:-ubuntu}${NC}   ${WHITE}🔑 Pass : ${CYAN}${USER_PASS:-1234}${NC}"
  echo -e "${WHITE}⚙️  Spec : ${CYAN}${RAM_GB:-4}G RAM | ${CPU_CORES:-2} cores${NC}"
  echo -e "${WHITE}👉 SSH  : ${GREEN}ssh ${USER_NAME:-ubuntu}@localhost -p ${HOST_PORT}${NC}"
  echo -e "${WHITE}👉 From your own machine (tunnel): ${GREEN}ssh -p 2222 ${USER_NAME:-ubuntu}@<sandbox-host>${NC}"
  echo -e "${RED}----------------------------------------------------------${NC}"
}

usage() {
  echo -e "${CYAN}Usage: ub <command>${NC}"
  echo -e "  ${GREEN}init${NC}      Install deps + Ubuntu 24.04 if missing, then boot (safe to re-run)"
  echo -e "  ${GREEN}start${NC}     If VM running → switch terminal into it; else boot then switch"
  echo -e "  ${GREEN}install${NC}   Wipe everything and fresh-install Ubuntu"
  echo -e "  ${GREEN}setboot${NC}   Auto-start Ubuntu when sandbox boots/reboots"
  echo -e "  ${GREEN}rmboot${NC}    Remove autostart"
  echo -e "  ${GREEN}clear${NC}     Stop VM and delete all Ubuntu data"
}

# ==========================================================
#  SELF-INSTALLER (runs when executed via curl one-liner)
# ==========================================================
self_install() {
  banner
  mkdir -p "$UB_DIR"
  # Save a copy of ourselves as the permanent "ub" tool
  if ! cat "$0" > "$UB_DIR/ub.tmp" 2>/dev/null || [ ! -s "$UB_DIR/ub.tmp" ]; then
    echo -e "${YELLOW}📥 Fetching installer from GitHub...${NC}"
    curl -sSL "$RAW_URL" -o "$UB_DIR/ub.tmp" || { echo -e "${RED}❌ Download failed.${NC}"; exit 1; }
  fi
  mv "$UB_DIR/ub.tmp" "$UB_DIR/ub"
  chmod +x "$UB_DIR/ub"

  # Put "ub" on PATH: prefer /usr/local/bin, fall back to ~/.local/bin
  if $SUDO ln -sf "$UB_DIR/ub" /usr/local/bin/ub 2>/dev/null; then
    echo -e "${GREEN}✅ Installed: /usr/local/bin/ub${NC}"
  else
    mkdir -p "$HOME/.local/bin"
    ln -sf "$UB_DIR/ub" "$HOME/.local/bin/ub" 2>/dev/null
    touch "$HOME/.bashrc"
    grep -q '.local/bin' "$HOME/.bashrc" || echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.bashrc"
    echo -e "${GREEN}✅ Installed: ~/.local/bin/ub${NC}"
  fi

  echo ""
  echo -e "${GREEN}🎉 Done! Now run:${NC}"
  echo -e "   ${CYAN}ub init${NC}    → install + boot Ubuntu 24.04"
  echo -e "   ${CYAN}ub start${NC}   → jump into the Ubuntu terminal"
  echo -e "   ${CYAN}ub setboot${NC} → auto-start on sandbox reboot"
}

# ==========================================================
#  DISPATCH
# ==========================================================
if [ "${1:-}" = "boot" ]; then
  cmd_boot; exit 0
fi

# If invoked as the curl one-liner (not yet saved as "ub"), self-install first.
if [ "$(basename "$0")" != "ub" ]; then
  self_install
  exit 0
fi

case "${1:-}" in
  init)    cmd_init ;;
  start)   cmd_start ;;
  install) cmd_install ;;
  setboot) cmd_setboot ;;
  rmboot)  cmd_rmboot ;;
  clear)   cmd_clear ;;
  *)       usage ;;
esac
