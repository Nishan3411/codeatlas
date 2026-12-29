# syntax=docker/dockerfile:1
# Not yet built or tested: Docker was not available on the machine where this was written.

FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS web
WORKDIR /src
ENV NEXT_TELEMETRY_DISABLED=1
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS build
WORKDIR /src
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
COPY requirements.txt ./
RUN /opt/venv/bin/pip install -r requirements.txt
COPY pyproject.toml LICENSE ./
COPY backend/codeatlas ./backend/codeatlas
RUN /opt/venv/bin/pip install --no-deps .
# The weights are pinned by commit and checked by SHA-256. In the image, the server needs no network for search.
RUN CODEATLAS_MODELS_DIR=/opt/models /opt/venv/bin/python -m codeatlas models pull static

FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin codeatlas \
 && install -d -o codeatlas -g codeatlas /data
COPY --from=build /opt/venv /opt/venv
COPY --from=build /opt/models /opt/models
COPY --from=web /src/out /opt/web
ENV PATH=/opt/venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    CODEATLAS_HOST=0.0.0.0 \
    CODEATLAS_PORT=7300 \
    CODEATLAS_DATA_DIR=/data \
    CODEATLAS_MODELS_DIR=/opt/models \
    CODEATLAS_FRONTEND_DIR=/opt/web
USER 10001:10001
WORKDIR /data
VOLUME /data
EXPOSE 7300
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import os, urllib.request as u; u.urlopen('http://127.0.0.1:' + os.environ['CODEATLAS_PORT'] + '/healthz', timeout=4)"]
# Listening on 0.0.0.0 needs CODEATLAS_ACCESS_TOKEN; without it the server refuses to start.
CMD ["python", "-m", "codeatlas", "serve"]
