FROM python:3.10-slim

# OpenCV runtime libs + a compiler (insightface builds a small C extension)
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential libgl1 libglib2.0-0 ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY main.py .

# Models live on a Railway volume mounted at /data (downloaded once, kept across deploys)
ENV DATA_DIR=/data
# "::" listens on IPv4 and IPv6 so Railway's private network works
CMD ["sh", "-c", "uvicorn main:app --host :: --port ${PORT:-8080}"]
