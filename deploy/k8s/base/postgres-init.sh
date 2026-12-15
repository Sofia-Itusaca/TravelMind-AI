#!/bin/sh
# Crea un usuario y un esquema por servicio. Solo se ejecuta con el volumen vacío.
set -eu
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v trip_pw="$TRIP_DB_PASSWORD" -v agent_pw="$AGENT_DB_PASSWORD" <<'SQL'
REVOKE ALL ON DATABASE travelmind FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE ROLE trip LOGIN PASSWORD :'trip_pw';
CREATE ROLE agent LOGIN PASSWORD :'agent_pw';
GRANT CONNECT ON DATABASE travelmind TO trip, agent;
CREATE SCHEMA trip AUTHORIZATION trip;
CREATE SCHEMA agent AUTHORIZATION agent;
SQL
