"""Piezas HTTP comunes: errores uniformes, trazas, registros JSON y token interno."""

import contextvars
import hmac
import json
import logging
import re
import sys
import time
import uuid
from datetime import UTC, datetime

from fastapi import FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

trace_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("trace_id", default="-")
_TRACE_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
_SECRET_RE = re.compile(r"(sk-ant-[\w-]+|Bearer\s+[^\s\"]+|://[^:/\s]+:[^@\s]+@)", re.IGNORECASE)


class JsonFormatter(logging.Formatter):
    def __init__(self, service: str):
        super().__init__()
        self.service = service

    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "ts": datetime.now(UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "service": self.service,
            "trace_id": trace_id_var.get(),
            "msg": record.getMessage(),
            **getattr(record, "fields", {}),
        }
        if record.exc_info:
            entry["exc"] = self.formatException(record.exc_info)
        return _SECRET_RE.sub("[oculto]", json.dumps(entry, ensure_ascii=False, default=str))


def setup_logging(service: str) -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter(service))
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(logging.INFO)
    for noisy in ("httpx", "httpcore", "uvicorn.access"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


class ApiError(Exception):
    def __init__(self, status: int, code: str, title: str, errors: list[dict] | None = None):
        super().__init__(title)
        self.status, self.code, self.title, self.errors = status, code, title, errors


def problem(status: int, code: str, title: str, errors: list[dict] | None = None) -> JSONResponse:
    trace = trace_id_var.get()
    body = {"type": "about:blank", "title": title, "status": status, "code": code, "trace_id": trace}
    if errors is not None:
        body["errors"] = errors
    return JSONResponse(body, status_code=status, media_type="application/problem+json")


PROBLEM_SCHEMA = {
    "type": "object",
    "required": ["type", "title", "status", "code", "trace_id"],
    "properties": {
        "type": {"type": "string"},
        "title": {"type": "string"},
        "status": {"type": "integer"},
        "code": {"type": "string"},
        "trace_id": {"type": "string"},
        "errors": {"type": "array", "items": {"type": "object"}},
    },
}


def problems(*statuses: int) -> dict:
    """Respuestas de error para documentar en OpenAPI."""
    content = {"application/problem+json": {"schema": PROBLEM_SCHEMA}}
    return {s: {"description": "Error", "content": content} for s in statuses}


def create_app(service: str, title: str, **kwargs) -> FastAPI:
    setup_logging(service)
    app = FastAPI(title=title, version="1.0.0", **kwargs)
    log = logging.getLogger("http")

    @app.middleware("http")
    async def trace(request: Request, call_next):
        incoming = request.headers.get("x-trace-id", "")
        trace_id = incoming if _TRACE_RE.match(incoming) else uuid.uuid4().hex
        trace_id_var.set(trace_id)
        start = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            log.exception("error no controlado")
            response = problem(500, "INTERNAL_ERROR", "Ocurrió un error inesperado.")
        response.headers["X-Trace-Id"] = trace_id
        if not request.url.path.startswith("/health"):
            fields = {
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "ms": round((time.perf_counter() - start) * 1000),
            }
            log.info("peticion", extra={"fields": fields})
        return response

    @app.exception_handler(ApiError)
    async def on_api_error(_: Request, exc: ApiError):
        return problem(exc.status, exc.code, exc.title, exc.errors)

    @app.exception_handler(HTTPException)
    async def on_http_error(_: Request, exc: HTTPException):
        if exc.status_code == 400:  # el cuerpo no es texto UTF-8 válido
            return problem(422, "VALIDATION_ERROR", "Revisa los datos enviados.")
        response = problem(exc.status_code, f"HTTP_{exc.status_code}", str(exc.detail))
        response.headers.update(exc.headers or {})
        return response

    @app.exception_handler(RequestValidationError)
    async def on_validation(_: Request, exc: RequestValidationError):
        errors = []
        for e in exc.errors():
            path = [str(p) for p in e["loc"] if p not in ("body", "query", "path")]
            errors.append({"field": ".".join(path), "message": e["msg"].removeprefix("Value error, ")})
        return problem(422, "VALIDATION_ERROR", "Revisa los datos enviados.", errors)

    @app.get("/health/live", include_in_schema=False)
    async def live():
        return {"status": "ok"}

    return app


def internal_auth(token: str):
    async def check(authorization: str = Header(default="", include_in_schema=False)):
        if not hmac.compare_digest(authorization.encode(), f"Bearer {token}".encode()):
            raise ApiError(401, "UNAUTHORIZED", "Credencial interna inválida.")

    return check
