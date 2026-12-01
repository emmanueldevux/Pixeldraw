#!/bin/sh
# Starts: virtual screen, remote screen (noVNC), optional proxy relay, Chrome, and the Flow worker API.
set -e

: "${VNC_PASSWORD:?Set VNC_PASSWORD (it protects the sign-in screen, which is public)}"
: "${WORKER_TOKEN:?Set WORKER_TOKEN (Pixeldraw sends it as FLOW_WORKER_TOKEN)}"
PORT="${PORT:-6080}"
WORKER_PORT="${WORKER_PORT:-8787}"

mkdir -p "$ACCOUNTS_DIR" "$FILES_DIR" "$FLOW_PROFILE_DIR" "$CHROME_PROFILE_DIR"
# The pool lists accounts from ACCOUNTS_DIR/*.json. The Chrome profile holds the real login, so this file can be empty.
[ -f "$ACCOUNTS_DIR/${FLOW_ACCOUNT_ID:-alice}.json" ] || echo '{}' > "$ACCOUNTS_DIR/${FLOW_ACCOUNT_ID:-alice}.json"
# A crashed Chrome leaves lock files behind that stop the next start
rm -f "$CHROME_PROFILE_DIR"/SingletonLock "$CHROME_PROFILE_DIR"/SingletonCookie "$CHROME_PROFILE_DIR"/SingletonSocket

x11vnc -storepasswd "$VNC_PASSWORD" /tmp/vncpass >/dev/null 2>&1

CHROME_PROXY_FLAG=""
GOST_PROGRAM=""
if [ -n "$PROXY_URL" ]; then
  # PROXY_URL looks like http://user:pass@host:port  (or socks5://user:pass@host:port)
  GOST_PROGRAM="[program:proxyrelay]
command=gost -L http://127.0.0.1:3128 -F $PROXY_URL
autorestart=true
priority=5
stdout_logfile=/dev/stdout
stdout_logfile_maxbytes=0
stderr_logfile=/dev/stderr
stderr_logfile_maxbytes=0
"
  CHROME_PROXY_FLAG="--proxy-server=http://127.0.0.1:3128"
else
  echo "WARNING: PROXY_URL is not set, Chrome will use this server's own IP address." >&2
fi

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

$GOST_PROGRAM
[program:chrome]
command=google-chrome --remote-debugging-port=9222 --user-data-dir=$CHROME_PROFILE_DIR $CHROME_PROXY_FLAG --no-sandbox --disable-dev-shm-usage --no-first-run --no-default-browser-check --window-size=1366,860 --window-position=0,0 https://flow.google.com
autorestart=true
priority=10
startsecs=3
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
