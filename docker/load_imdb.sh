#!/bin/bash
# 把 JOB 的 2013 IMDb 快照装进 PGDATA。原始 CSV 在这一层结束前删掉。
set -euo pipefail

export PGDATA="${PGDATA:-/opt/qalgo/pgdata}"
mkdir -p "$PGDATA"
chown postgres:postgres "$PGDATA"

if [[ ! -f "$PGDATA/PG_VERSION" ]]; then
  gosu postgres initdb --username=postgres --auth-local=trust --auth-host=trust
fi

cat >> "$PGDATA/postgresql.conf" << 'EOF'
listen_addresses = '*'
shared_preload_libraries = 'pg_hint_plan'
shared_buffers = 512MB
work_mem = 32MB
maintenance_work_mem = 512MB
max_parallel_workers_per_gather = 0
max_parallel_workers = 0
fsync = off
full_page_writes = off
synchronous_commit = off
EOF
echo "host all all 0.0.0.0/0 trust" >> "$PGDATA/pg_hba.conf"
echo "host all all ::/0 trust" >> "$PGDATA/pg_hba.conf"

gosu postgres pg_ctl -D "$PGDATA" -w start
until gosu postgres pg_isready -q; do sleep 1; done

gosu postgres psql -v ON_ERROR_STOP=1 -d postgres -c "SELECT 1 FROM pg_database WHERE datname = 'imdb'" | grep -q 1 \
  || gosu postgres psql -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE imdb"

mkdir -p /tmp/imdb-src
if [[ ! -f /tmp/imdb.tgz ]]; then
  curl -fL --retry 5 --retry-delay 2 -o /tmp/imdb.tgz https://event.cwi.nl/da/job/imdb.tgz
fi
tar -xzf /tmp/imdb.tgz -C /tmp/imdb-src
csv="$(find /tmp/imdb-src -name title.csv -print -quit)"
dir="$(dirname "$csv")"
schema="$(find "$dir" -maxdepth 1 -name 'schema*.sql' -print -quit)"
if [[ -z "${schema}" ]]; then
  schema="$(find /tmp/imdb-src -name 'schema*.sql' -print -quit || true)"
fi
if [[ -n "${schema}" ]]; then
  sed -E '/^[[:space:]]*(\\copy|COPY)[[:space:]]/Id' "$schema" > /tmp/schema.sql
  gosu postgres psql -v ON_ERROR_STOP=1 -d imdb -f /tmp/schema.sql
fi

tables=(
  aka_name aka_title cast_info char_name comp_cast_type company_name company_type
  complete_cast info_type keyword kind_type link_type movie_companies movie_info
  movie_info_idx movie_keyword movie_link name person_info role_type title
)
for table in "${tables[@]}"; do
  gosu postgres psql -v ON_ERROR_STOP=1 -d imdb -c \
    "\\copy ${table} FROM '${dir}/${table}.csv' WITH (FORMAT csv, DELIMITER ',', NULL '', ESCAPE '\\')"
done

curl -fsSL -o /tmp/fkindexes.sql https://raw.githubusercontent.com/gregrahn/join-order-benchmark/master/fkindexes.sql
gosu postgres psql -v ON_ERROR_STOP=1 -d imdb -f /tmp/fkindexes.sql
gosu postgres psql -v ON_ERROR_STOP=1 -d imdb -c "CREATE EXTENSION IF NOT EXISTS pg_hint_plan"
gosu postgres psql -v ON_ERROR_STOP=1 -d imdb -c "ANALYZE"
gosu postgres psql -v ON_ERROR_STOP=1 -d imdb -c "SELECT COUNT(*) FROM title"

# 运行时参数回到实验口径。数据文件与 shared_buffers 无关。
gosu postgres pg_ctl -D "$PGDATA" -m fast -w stop
cat > "$PGDATA/postgresql.conf" << 'EOF'
listen_addresses = '*'
shared_preload_libraries = 'pg_hint_plan'
shared_buffers = 128MB
work_mem = 32MB
maintenance_work_mem = 256MB
max_parallel_workers_per_gather = 0
max_parallel_workers = 0
max_wal_size = 4GB
EOF
echo "host all all 0.0.0.0/0 trust" >> "$PGDATA/pg_hba.conf"
echo "host all all ::/0 trust" >> "$PGDATA/pg_hba.conf"
chown -R postgres:postgres "$PGDATA"
rm -rf /tmp/imdb-src /tmp/imdb.tgz /tmp/fkindexes.sql
