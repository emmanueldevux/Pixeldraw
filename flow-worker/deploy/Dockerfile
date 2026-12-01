# Flow worker + real Chrome + a remote screen (noVNC), in one container.
# Build context = flow-worker/   (Railway: root directory "flow-worker", RAILWAY_DOCKERFILE_PATH=deploy/Dockerfile)
FROM python:3.11-slim-bookworm

ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg wget \
      xvfb x11vnc novnc websockify supervisor \
      fonts-liberation fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

# Google Chrome (stable)
RUN wget -q -O /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
    && apt-get update && apt-get install -y --no-install-recommends /tmp/chrome.deb \
    && rm -f /tmp/chrome.deb && rm -rf /var/lib/apt/lists/*

# gost: tiny local relay that adds the proxy username/password (Chrome cannot take them on the command line)
RUN curl -fsSL https://github.com/ginuerzh/gost/releases/download/v2.12.0/gost_2.12.0_linux_amd64.tar.gz \
    | tar -xz -C /usr/local/bin gost && chmod +x /usr/local/bin/gost

WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN chmod +x deploy/start.sh

# Everything that must survive a redeploy lives on the /data volume (attach one in Railway).
ENV ACCOUNTS_DIR=/data/accounts \
    FILES_DIR=/data/files \
    FLOW_PROFILE_DIR=/data/stealth-profiles \
    CHROME_PROFILE_DIR=/data/chrome-profile \
    FLOW_DRIVER=playwright \
    WORKER_PORT=8787 \
    DISPLAY=:99

# PORT (set by Railway) serves the sign-in screen; the worker API listens on WORKER_PORT, private network only.
CMD ["deploy/start.sh"]
