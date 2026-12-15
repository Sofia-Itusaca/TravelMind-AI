import asyncio
import hashlib
import time
from collections import defaultdict, deque
from urllib.parse import urlsplit

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Request
from tm_common.web import ApiError

_hasher = PasswordHasher()
# Se verifica cuando el correo no existe, para que la respuesta tarde lo mismo.
_DUMMY = _hasher.hash("contraseña-inexistente")
_gate = asyncio.Semaphore(4)  # Argon2 usa 64 MiB por operación


async def hash_password(password: str) -> str:
    async with _gate:
        return await asyncio.to_thread(_hasher.hash, password)


async def verify_password(stored: str | None, password: str) -> bool:
    def check() -> bool:
        try:
            return _hasher.verify(stored or _DUMMY, password) and stored is not None
        except (VerificationError, InvalidHashError):
            return False

    async with _gate:
        return await asyncio.to_thread(check)


def hash_token(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


class RateLimiter:
    """Ventana deslizante en memoria. Es por réplica: con varias, el límite efectivo se multiplica."""

    def __init__(self, limit: int, seconds: int):
        self.limit, self.seconds = limit, seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def _window(self, key: str) -> deque[float]:
        now = time.monotonic()
        if len(self._hits) > 10_000:
            self._hits = defaultdict(deque, {k: v for k, v in self._hits.items() if v[-1] > now - self.seconds})
        hits = self._hits[key]
        while hits and hits[0] <= now - self.seconds:
            hits.popleft()
        return hits

    def check(self, key: str) -> None:
        blocked = len(self._window(key)) >= self.limit
        if not self._hits[key]:
            del self._hits[key]
        if blocked:
            raise ApiError(429, "TOO_MANY_ATTEMPTS", "Demasiados intentos. Espera unos minutos.")

    def hit(self, key: str) -> None:
        self._window(key).append(time.monotonic())

    def clear(self, key: str) -> None:
        self._hits.pop(key, None)


async def verify_same_origin(request: Request) -> None:
    """Defensa CSRF: rechaza escrituras iniciadas por otro sitio."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    site = request.headers.get("sec-fetch-site")
    if site:
        allowed = site in ("same-origin", "none")
    else:
        origin = request.headers.get("origin")
        allowed = not origin or urlsplit(origin).netloc == request.headers.get("host")
    if not allowed:
        raise ApiError(403, "CROSS_SITE", "Solicitud rechazada por seguridad.")
