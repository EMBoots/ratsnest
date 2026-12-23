# Ratsnest: everything it keeps (accounts, sites, pictures, backups, library cache) is in /data.
FROM python:3.13-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    RATSNEST_HOST=0.0.0.0 \
    RATSNEST_PORT=8770 \
    RATSNEST_DATA=/data

WORKDIR /app
# every .py module server.py needs (tests/test_server.py checks this list)
COPY server.py accounts.py libs.py reader.py ./
COPY app ./app

RUN useradd --system --uid 1000 --home /app ratsnest \
 && mkdir -p /data \
 && chown ratsnest /data
USER ratsnest

EXPOSE 8770
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8770/api/health', timeout=4)" || exit 1

CMD ["python", "server.py"]
