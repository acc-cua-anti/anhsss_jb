#!/usr/bin/env bash
# NOLE · TUBAN Private Workbench — Linux & macOS Uninstaller
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
OS="$(uname -s)"

NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || { echo "[x] Không tìm thấy node, không thể chạy gỡ cài đặt."; exit 1; }

echo "[*] Đóng Antigravity Desktop (nếu đang mở)..."
if [ "$OS" = "Darwin" ]; then
  osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
  sleep 1
  pkill -x Antigravity >/dev/null 2>&1 || true
else
  pkill -x antigravity >/dev/null 2>&1 || true
  pkill -x Antigravity >/dev/null 2>&1 || true
fi
sleep 1

echo "[*] Dừng Local Divert Proxy và gỡ dịch vụ tự khởi động..."
if [ "$OS" = "Linux" ] && command -v systemctl >/dev/null 2>&1; then
  systemctl --user disable --now aya-divert.service >/dev/null 2>&1 || true
  rm -f "$HOME/.config/systemd/user/aya-divert.service" "$HOME/.config/autostart/aya-divert.desktop"
  systemctl --user daemon-reload >/dev/null 2>&1 || true
elif [ "$OS" = "Darwin" ]; then
  UID_NOW="$(id -u)"
  for lbl in "com.aya.divert" "com.agarmor.divert"; do
    launchctl bootout "gui/$UID_NOW/$lbl" >/dev/null 2>&1 || true
    rm -f "$HOME/Library/LaunchAgents/$lbl.plist"
  done
fi
"$NODE_BIN" "$CLI" divert stop >/dev/null 2>&1 || true

echo "[*] Mở đóng băng trình cập nhật (khôi phục app-update.yml gốc)..."
"$NODE_BIN" "$CLI" update unfreeze --apply || echo "    [!] Bỏ qua bước mở băng (chưa từng đóng băng)."

echo "[*] Hoàn tác toàn bộ các tầng (App + CLI) về bản gốc..."
"$NODE_BIN" "$CLI" cli uninstall --apply >/dev/null 2>&1 || true
"$NODE_BIN" "$CLI" uninstall --apply

echo ""
echo "[OK] Đã khôi phục hoàn toàn Antigravity về trạng thái nguyên bản của nhà phát hành."
