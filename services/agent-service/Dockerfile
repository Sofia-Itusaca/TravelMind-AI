# Contexto de construcción: services/
FROM ghcr.io/astral-sh/uv:python3.13-alpine AS deps
WORKDIR /src
ENV UV_PROJECT_ENVIRONMENT=/venv UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1
COPY pyproject.toml uv.lock ./
COPY trip-service/pyproject.toml trip-service/
COPY agent-service/pyproject.toml agent-service/
COPY travel-data-service/pyproject.toml travel-data-service/
RUN uv sync --frozen --no-dev --package agent-service

FROM python:3.13-alpine
RUN apk upgrade --no-cache \
  && adduser -D -H -u 10001 -s /sbin/nologin app \
  && pip uninstall -y pip
WORKDIR /app
ENV PATH=/venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY --from=deps /venv /venv
COPY common/tm_common ./tm_common
COPY agent-service/agent_service ./agent_service
COPY --chown=root:root agent-service/alembic.ini ./
COPY --chown=root:root agent-service/migrations ./migrations
USER 10001
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=5 \
  CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/health/ready', timeout=2)"]
CMD ["uvicorn", "--factory", "agent_service.main:build_app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--no-server-header"]
