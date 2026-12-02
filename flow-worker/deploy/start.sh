#!/bin/sh
# Starts: virtual screen, remote screen (noVNC), and the Flow worker API.
# Chrome is launched per-job by the driver, on the profile directory the driver picks.
set -e

: "${VNC_PASSWORD:?Set VNC_PASSWORD (it protects the sign-in screen, which is public)}"
: "${WORKER_TOKEN:?Set WORKER_TOKEN (Pixeldraw sends it as FLOW_WORKER_TOKEN)}"
PORT="${PORT:-6080}"
WORKER_PORT="${WORKER_PORT:-8787}"

mkdir -p "$ACCOUNTS_DIR" "$FILES_DIR" "$FLOW_PROFILE_DIR"

# Clean any stale Chrome locks in ALL profile dirs (a crashed job can leave them)
find "$ACCOUNTS_DIR" -maxdepth 2 -name 'lockfile' -o -name 'SingletonLock' 2>/dev/null | xargs -r rm -f || true
rm -f "$CHROME_PROFILE_DIR"/SingletonLock "$CHROME_PROFILE_DIR"/SingletonCookie "$CHROME_PROFILE_DIR"/SingletonSocket 2>/dev/null || true

x11vnc -storepasswd "$VNC_PASSWORD" /tmp/vncpass >/dev/null 2>&1

cat > /tmp/supervisord.conf <<EOF
[supervisord]
nodaemon=true
user=root
logfile=/dev/null
pidfile=/tmp/supervisord.pid

[program:xvfb]
command=Xvfb :99 -screen 0 1366x900x24 -nolisten tcp
autorestart=true
priority=1

[program:vnc]
command=x11vnc -display :99 -forever -shared -rfbauth /tmp/vncpass -localhost -rfbport 5900 -noxdamage
autorestart=true
priority=2
startsecs=2

[program:novnc]
command=websockify --web /usr/share/novnc $PORT localhost:5900
autorestart=true
priority=3
stdout_logfile=/dev/stdout
stdout_logfile_maxbytes=0
stderr_logfile=/dev/stderr
stderr_logfile_maxbytes=0

[program:worker]
command=python -m uvicorn app.main:app --host :: --port $WORKER_PORT
directory=/srv
autorestart=true
priority=20
startsecs=3
stdout_logfile=/dev/stdout
stdout_logfile_maxbytes=0
stderr_logfile=/dev/stderr
stderr_logfile_maxbytes=0
EOF

exec supervisord -c /tmp/supervisord.conf