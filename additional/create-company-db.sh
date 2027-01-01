#!/usr/bin/env bash

set -euo pipefail

code="${1:-}"
if ! [[ "$code" =~ ^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$ ]]; then
  echo "Usage: $0 <company-code>  (3-30 lowercase letters, numbers or hyphens, no hyphen at the ends)" >&2
  exit 1
fi

name="company_$code"
password="$(openssl rand -hex 24)"

# shellcheck disable=SC2016 # the variables are the container's
docker exec -i "${POSTGRES_CONTAINER:-powergrip-postgres}" \
  sh -c 'psql -qX -v ON_ERROR_STOP=1 -v main="$POSTGRES_DB" -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<SQL
CREATE ROLE "$name" LOGIN PASSWORD '$password';
CREATE DATABASE "$name" OWNER "$name";
REVOKE ALL ON DATABASE "$name" FROM PUBLIC;
REVOKE CONNECT ON DATABASE :"main" FROM PUBLIC;
SQL

echo "DATABASE_URL=postgresql://$name:$password@localhost:5432/$name"
