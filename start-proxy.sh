#!/usr/bin/env bash
# NOLE · TUBAN Private Workbench — Ensure local divert proxy is running
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"

NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] && [ -f "$CLI" ] || exit 0

PORT=50100
if [ -f "$KIT/agarmor.config.json" ]; then
  P="$(sed -n 's/.*"port"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$KIT/agarmor.config.json" | head -n 1)"
  [ -n "$P" ] && PORT="$P"
fi

# Fast curl liveness probe (<10ms, avoids cold-starting Node on every shell open)
if command -v curl >/dev/null 2>&1; then
  if [ "$(curl -fsS --noproxy '*' --max-time 1 "http://127.0.0.1:${PORT}/__agarmor_alive" 2>/dev/null || true)" = "ok" ]; then
    exit 0
  fi
else
  ST="$("$NODE_BIN" "$CLI" divert status --json 2>/dev/null || true)"
  case "$ST" in
    *'"listening": true'*|*'"listening":true'*) exit 0 ;;
  esac
fi

mkdir -p "$KIT/logs"
echo "$(date '+%Y-%m-%dT%H:%M:%S') Proxy chưa chạy, tự động khởi động lại..." >>"$KIT/logs/autostart.log"
"$NODE_BIN" "$CLI" divert start --watchdog >>"$KIT/logs/autostart.log" 2>&1
