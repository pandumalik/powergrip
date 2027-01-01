#!/usr/bin/env bash
# Creates an empty database for one company, with its own user that cannot open any other company's.
#
#   ./additional/create-company-db.sh <company-code>
#
# Prints the DATABASE_URL for that company's backend, which creates the tables when it starts.
# The password is shown only once. An existing company is never changed.
# POSTGRES_CONTAINER: the Postgres container to use (default: powergrip-postgres).

set -euo pipefail

code="${1:-}"
# Same rule as frontend/src/utils/company.ts: the code is also the company's subdomain.
if ! [[ "$code" =~ ^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$ ]]; then
  echo "Usage: $0 <company-code>  (3-30 lowercase letters, numbers or hyphens, no hyphen at the ends)" >&2
  exit 1
fi

name="company_$code"
password="$(openssl rand -hex 24)"

# CONNECT is open to every user by default, also on the main database, which holds Keycloak's tables.
# shellcheck disable=SC2016 # the variables are the container's
docker exec -i "${POSTGRES_CONTAINER:-powergrip-postgres}" \
  sh -c 'psql -qX -v ON_ERROR_STOP=1 -v main="$POSTGRES_DB" -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<SQL
CREATE ROLE "$name" LOGIN PASSWORD '$password';
CREATE DATABASE "$name" OWNER "$name";
REVOKE ALL ON DATABASE "$name" FROM PUBLIC;
REVOKE CONNECT ON DATABASE :"main" FROM PUBLIC;
SQL

echo "DATABASE_URL=postgresql://$name:$password@localhost:5432/$name"
