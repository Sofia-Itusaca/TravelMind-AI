#!/bin/sh
# Ejecuta las pruebas de backend con un PostgreSQL desechable. Uso: sh services/test.sh [argumentos de pytest]
set -e
cd "$(dirname "$0")"
export MSYS_NO_PATHCONV=1
SRC=$(pwd -W 2>/dev/null || pwd)
NET=travelmind-test
DB=travelmind-test-db
cleanup() { docker rm -fv "$DB" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
docker build -q -t travelmind-test -f Dockerfile.test . >/dev/null
docker network create "$NET" >/dev/null
docker run -d --name "$DB" --network "$NET" --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=admin postgres:17-alpine >/dev/null
until docker exec "$DB" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do sleep 1; done
docker run --rm --network "$NET" -v "$SRC:/src" \
  -e TEST_ADMIN_URL="postgresql://postgres:admin@$DB:5432/postgres" travelmind-test \
  sh -c 'ruff format --check -q . && ruff check . && pytest "$@"' sh "$@"
