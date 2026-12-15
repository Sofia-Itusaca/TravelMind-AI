#!/bin/sh
# Contratos OpenAPI de los tres servicios con Schemathesis. Requiere `travelmind start` y la imagen travelmind-test
# (la crea services/test.sh). Uso: sh tests/contract/run.sh
set -e
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/../.."
TOKEN=$(sed -n 's/^INTERNAL_API_TOKEN=//p' .env)
export TOKEN
docker run --rm --network travelmind_default -e TOKEN travelmind-test sh -c '
COOKIE=$(python - <<PY
import json, secrets, urllib.request as u
body = {"name": "Contrato", "email": f"contrato-{secrets.token_hex(6)}@example.com", "password": secrets.token_urlsafe(18)}
r = u.Request("http://trip-service:8000/api/v1/auth/register", json.dumps(body).encode(), {"Content-Type": "application/json"})
print(u.urlopen(r).headers["Set-Cookie"].split(";")[0])
PY
)
CHECKS=status_code_conformance,content_type_conformance,response_schema_conformance
code=0
EXTRA=,not_a_server_error
run() { echo "=== $1"; shift; schemathesis run "$@" --checks $CHECKS$EXTRA --max-examples 40 --seed 1 || code=1; }
run trip-service http://trip-service:8000/openapi.json -H "Cookie: $COOKIE" --exclude-path /api/v1/auth/logout
run travel-data-service http://travel-data-service:8000/openapi.json -H "Authorization: Bearer $TOKEN"
# Documenta 502 y 504 para fallas de sus dependencias; un 500 seguiría fallando por no estar en el contrato.
EXTRA=
run agent-service http://agent-service:8000/openapi.json -H "Authorization: Bearer $TOKEN"
exit $code'
