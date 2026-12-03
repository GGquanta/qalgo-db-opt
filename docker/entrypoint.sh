#!/bin/bash
set -euo pipefail

export PGDATA="${PGDATA:-/opt/qalgo/pgdata}"
export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-5432}"
export PGUSER="${PGUSER:-postgres}"
export PYTHONPATH="/opt/qalgo${PYTHONPATH:+:$PYTHONPATH}"
export COCKPIT_DATA="${COCKPIT_DATA:-/opt/qalgo/cockpit/data}"
cd /opt/qalgo
export PATH="/opt/qalgo/venv/bin:${PATH}"
export WORKLOAD_ROOT="${WORKLOAD_ROOT:-/opt/qalgo/third_party/VLDB26-QDBO/workloads/join_ordering}"

cmd="${1:-postgres}"
shift || true

case "$cmd" in
  postgres)
    exec docker-entrypoint.sh postgres \
      -c shared_buffers=128MB \
      -c work_mem=32MB \
      -c max_parallel_workers_per_gather=0 \
      -c max_parallel_workers=0 \
      -c shared_preload_libraries=pg_hint_plan \
      "$@"
    ;;
  cockpit)
    exec python /opt/qalgo/lab/serve.py
    ;;
  analyze|reproduce|sqlite|index)
    exec python -m lab "$cmd" "$@"
    ;;
  *)
    exec "$cmd" "$@"
    ;;
esac
