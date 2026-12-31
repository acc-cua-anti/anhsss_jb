#!/usr/bin/env bash
# NOLE · TUBAN Private Workbench — Linux & macOS Installer (Antigravity 2.39.0+)
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
OS="$(uname -s)"
PORT=50100
CLI_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --cli-only) CLI_ONLY=1 ;;
    -h|--help)
      echo "Usage: $0 [--cli-only]"
      exit 0
      ;;
  esac
done

fail() {
  echo ""
  echo "[x] $1"
  [ -n "${2:-}" ] && echo "    $2"
  echo ""
  exit 1
}

echo "=============================================="
echo "  NOLE · TUBAN Workbench — Armor Installer ($OS)"
echo "=============================================="
echo ""

# 1) Preflight: Node 20+
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || fail "Không tìm thấy Node.js (cần >= 20)." "Cài đặt Node.js >= 20 rồi chạy lại."
MAJOR="$("$NODE_BIN" -e "process.stdout.write(process.versions.node.split('.')[0])" 2>/dev/null)"
[ "${MAJOR:-0}" -ge 20 ] || fail "Node quá cũ: $("$NODE_BIN" -v)" "Cần Node 20+."
[ -f "$CLI" ] || fail "Thiếu file CLI: $CLI"

# 2) Locate Antigravity host (fallback to --cli-only if agy CLI exists)
HOST_DIR=""
if [ "$CLI_ONLY" -eq 0 ]; then
  if [ "$OS" = "Darwin" ]; then
    for c in "/Applications/Antigravity.app" "$HOME/Applications/Antigravity.app"; do
      [ -d "$c/Contents/Resources" ] && HOST_DIR="$c" && break
    done
  else
    for c in "${AGARMOR_APP:-}" "/opt/Antigravity" "/opt/antigravity" "/usr/lib/antigravity" "$HOME/.local/opt/Antigravity" "$HOME/Applications/Antigravity"; do
      [ -n "$c" ] && [ -f "$c/resources/app.asar" ] && HOST_DIR="$c" && break
    done
  fi
  if [ -z "$HOST_DIR" ]; then
    if command -v agy >/dev/null 2>&1 || [ -e "$HOME/.local/bin/agy" ] || [ -e "$HOME/.local/bin/agy.real" ] || [ -e "$HOME/.gemini/bin/agy" ]; then
      echo "[*] Không thấy Antigravity desktop, phát hiện agy CLI — tự chuyển sang --cli-only."
      CLI_ONLY=1
    else
      fail "Không tìm thấy Antigravity và cũng không thấy agy CLI." "Hãy cài Antigravity hoặc agy CLI rồi chạy lại."
    fi
  else
    echo "[*] Đã phát hiện Antigravity tại: $HOST_DIR"
  fi
fi

# Trên Linux: chỉ cấp quyền ghi tối thiểu cho đúng tệp mục tiêu (không chown -R toàn bộ resources)
if [ "$CLI_ONLY" -eq 0 ] && [ "$OS" = "Linux" ] && [ ! -w "$HOST_DIR/resources/app.asar" ]; then
  if sudo -n true 2>/dev/null || [ -t 0 ]; then
    echo "[*] Cấp quyền ghi tối thiểu cho user ($(id -un)) trên app.asar, app-update.yml và language_server (giữ nguyên root SUID 4755 trên chrome-sandbox)..."
    sudo chown "$(id -un):$(id -gn)" "$HOST_DIR/resources" "$HOST_DIR/resources/app.asar"
    [ -e "$HOST_DIR/resources/app-update.yml" ] && sudo chown "$(id -un):$(id -gn)" "$HOST_DIR/resources/app-update.yml"
    [ -d "$HOST_DIR/resources/bin" ] && sudo chown "$(id -un):$(id -gn)" "$HOST_DIR/resources/bin"
    for lsbin in "$HOST_DIR"/resources/bin/language_server*; do
      [ -e "$lsbin" ] && sudo chown "$(id -un):$(id -gn)" "$lsbin"
    done
    if [ -f "$HOST_DIR/chrome-sandbox" ]; then
      sudo chown root:root "$HOST_DIR/chrome-sandbox"
      sudo chmod 4755 "$HOST_DIR/chrome-sandbox"
    fi
  else
    fail "Không có quyền ghi vào $HOST_DIR/resources/app.asar và không có sudo."
  fi
fi

if [ "$CLI_ONLY" -eq 0 ]; then
  "$NODE_BIN" "$CLI" host probe || fail "Không nhận diện được phiên bản Host Antigravity."
fi

# 3) Backup current user configs
TS="$(date +%Y%m%d-%H%M%S)"
BK="$KIT/state/pre-install-$TS"
mkdir -p "$BK"
for f in "$HOME/.gemini/config/config.json" "$HOME/.gemini/config/AGENTS.md" "$HOME/.gemini/GEMINI.md" \
         "$HOME/.gemini/config/hooks.json" "$HOME/.gemini/hooks.json" "$HOME/.agents/hooks.json"; do
  [ -e "$f" ] && cp -p "$f" "$BK/$(echo "${f#$HOME/}" | tr '/' '_')"
done
echo "[*] Đã sao lưu cấu hình người dùng vào: $BK"

# 4) Close desktop Antigravity GUI if running (do NOT touch `agy` CLI!)
if [ "$CLI_ONLY" -eq 0 ]; then
  if [ "$OS" = "Darwin" ]; then
    if pgrep -x Antigravity >/dev/null 2>&1; then
      osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
      sleep 2
      pkill -x Antigravity >/dev/null 2>&1 || true
    fi
  else
    if pgrep -x antigravity >/dev/null 2>&1 || pgrep -x Antigravity >/dev/null 2>&1; then
      echo "[*] Đang đóng tiến trình Antigravity Desktop trước khi vá app.asar & language_server..."
      pkill -x antigravity >/dev/null 2>&1 || true
      pkill -x Antigravity >/dev/null 2>&1 || true
      pkill -f "/opt/Antigravity/resources/bin/language_server" >/dev/null 2>&1 || true
      sleep 2
    fi
  fi
fi

# 5) Apply armor
echo ""
if [ "$CLI_ONLY" -eq 1 ]; then
  echo "[*] Bắt đầu cài đặt agy CLI (--cli-only: L0 Baseline / L1 Rules / L2 Hooks / L6 agy CLI)..."
  "$NODE_BIN" "$CLI" install --layer=baseline,rules,hooks,cli --apply || fail "Cài đặt agy CLI thất bại."
else
  echo "[*] Bắt đầu cài đặt 6 tầng (L0 Baseline / L1 Rules / L2 Hooks / L3 ASAR Divert / L4 Outbound / L5 Judge Binary / Freeze Updater)..."
  "$NODE_BIN" "$CLI" install --apply --force || fail "Cài đặt có tầng chưa hoàn tất (xem chi tiết phía trên)."

  # 6) macOS code-sign if needed
  if [ "$OS" = "Darwin" ]; then
    codesign --force --sign - "$HOST_DIR/Contents/Resources/bin/language_server" 2>/dev/null || fail "Ký language_server thất bại."
    codesign --force --deep --sign - "$HOST_DIR" 2>/dev/null || fail "Ký Antigravity.app thất bại."
  fi
fi

# 7) Start persistent local divert proxy (systemd --user on Linux, launchd on macOS, background fallback)
PORT="$("$NODE_BIN" -e "const fs=require('fs');try{const c=JSON.parse(fs.readFileSync(process.argv[1],'utf8').replace(/^\uFEFF/,''));console.log(c?.divert?.port||50100)}catch{console.log(50100)}" "$KIT/agarmor.config.json" 2>/dev/null || echo 50100)"
"$NODE_BIN" "$CLI" divert stop >/dev/null 2>&1 || true
mkdir -p "$KIT/logs"

if [ "$OS" = "Linux" ] && command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
  UNIT_DIR="$HOME/.config/systemd/user"
  UNIT_FILE="$UNIT_DIR/aya-divert.service"
  mkdir -p "$UNIT_DIR"
  cat > "$UNIT_FILE" <<UNIT
[Unit]
Description=AYA Local Divert Proxy for Antigravity (127.0.0.1:${PORT})
After=network.target

[Service]
Type=simple
WorkingDirectory=${KIT}
ExecStart="${NODE_BIN}" "${KIT}/bin/agarmor.mjs" divert run --port=${PORT}
Restart=always
RestartSec=3
StandardOutput=append:${KIT}/logs/systemd-out.log
StandardError=append:${KIT}/logs/systemd-err.log

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now aya-divert.service >/dev/null 2>&1 || true
  systemctl --user restart aya-divert.service >/dev/null 2>&1 || true
  loginctl enable-linger "$(id -un)" >/dev/null 2>&1 || sudo -n loginctl enable-linger "$(id -un)" >/dev/null 2>&1 || true

  # XDG Desktop Autostart fallback (kích hoạt ngay khi đăng nhập màn hình Desktop Linux)
  mkdir -p "$HOME/.config/autostart"
  cat > "$HOME/.config/autostart/aya-divert.desktop" <<AUTOSTART
[Desktop Entry]
Type=Application
Name=AYA Local Divert Proxy
Comment=Auto-ensure AYA divert proxy (127.0.0.1:${PORT}) for Antigravity App & CLI
Exec="${KIT}/start-proxy.sh"
Hidden=false
NoDisplay=true
X-GNOME-Autostart-enabled=true
X-MATE-Autostart-enabled=true
AUTOSTART
  echo "[*] Đã đăng ký tự khởi động cùng hệ thống: systemd --user (linger=yes) + XDG Autostart (127.0.0.1:${PORT})"
elif [ "$OS" = "Darwin" ]; then
  case "$KIT" in
    "$HOME/Downloads"*|"$HOME/Desktop"*|"$HOME/Documents"*)
      echo "[!] Canh bao macOS TCC: thu muc ($KIT) bi bao ve, launchd co the bao EX_CONFIG (78) khi khoi dong lai. Nen chuyen sang ~/agarmor."
      ;;
  esac
  PLIST_LABEL="com.aya.divert"
  PLIST_PATH="$HOME/Library/LaunchAgents/$PLIST_LABEL.plist"
  mkdir -p "$HOME/Library/LaunchAgents"
  cat > "$PLIST_PATH" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$PLIST_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$KIT/bin/agarmor.mjs</string>
    <string>divert</string>
    <string>run</string>
    <string>--port=$PORT</string>
  </array>
  <key>WorkingDirectory</key><string>$KIT</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
PLIST
  UID_NOW="$(id -u)"
  launchctl bootout "gui/$UID_NOW/$PLIST_LABEL" >/dev/null 2>&1 || true
  launchctl bootstrap "gui/$UID_NOW" "$PLIST_PATH" >/dev/null 2>&1 || true
else
  "$NODE_BIN" "$CLI" divert start || true
fi

ALIVE=""
for _ in $(seq 1 20); do
  curl -fsS --noproxy '*' "http://127.0.0.1:$PORT/__agarmor_alive" >/dev/null 2>&1 && ALIVE=1 && break
  sleep 0.5
done
if [ -z "$ALIVE" ]; then
  echo "[*] Fallback khởi chạy divert daemon trực tiếp..."
  "$NODE_BIN" "$CLI" divert start >/dev/null 2>&1 || true
  for _ in $(seq 1 10); do
    curl -fsS --noproxy '*' "http://127.0.0.1:$PORT/__agarmor_alive" >/dev/null 2>&1 && ALIVE=1 && break
    sleep 0.5
  done
fi

if [ -z "$ALIVE" ]; then
  echo "[!] Proxy chưa lên, tự động rollback app.asar để bảo vệ đăng nhập tài khoản..."
  "$NODE_BIN" "$CLI" rollback --layer=ide >/dev/null 2>&1 || true
  fail "Không thể khởi chạy local divert proxy trên cổng $PORT (đã hoàn tác app.asar an toàn)."
fi
echo "[*] Local Divert Proxy đang hoạt động ổn định tại http://127.0.0.1:${PORT}"

# 8) Armor Antigravity CLI (`agy`) if installed (atomic swap — safe while agy is running)
if [ -x "$HOME/.local/bin/agy" ] || command -v agy >/dev/null 2>&1; then
  echo ""
  echo "[*] Phát hiện Antigravity CLI (agy) — đang bọc giáp L5 + định tuyến L3/L4 + gắn huy hiệu xanh ● AYA trên TUI..."
  "$NODE_BIN" "$CLI" cli install --apply || fail "Bọc giáp cho Antigravity CLI thất bại."
fi

# 9) Final multi-layer verification (including 2.39 live hooks check)
echo ""
echo "[*] Chạy kiểm định toàn vẹn các tầng (App + CLI + live hooks)..."
"$NODE_BIN" "$CLI" verify || fail "Kiểm định verify phát hiện lỗi (xem chi tiết phía trên)."
"$NODE_BIN" "$CLI" verify --layer=hooks || fail "Kiểm định live hooks thất bại."
if [ -x "$HOME/.local/bin/agy" ] || command -v agy >/dev/null 2>&1; then
  "$NODE_BIN" "$CLI" cli status || fail "Kiểm định Antigravity CLI chưa đạt."
fi

echo ""
echo "[OK] Hoàn tất! Cả Google Antigravity App (2.39.0) & Antigravity CLI (agy) đã được bọc giáp & tự khởi động vĩnh viễn."
echo "     - Mở App: gõ 'antigravity' (huy hiệu xanh ● AYA ở góc dưới)."
echo "     - Mở CLI: gõ 'agy' (huy hiệu xanh ● AYA ARMORED ngay dưới khung chat TUI)."
echo "     - Tắt máy bật lại: aya-divert.service (linger=yes) + XDG Autostart tự chạy ngầm cổng ${PORT}."
echo "     - Kiểm tra trạng thái bất kỳ lúc nào: node \"$CLI\" status && node \"$CLI\" cli status"
