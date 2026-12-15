"""PostgreSQL 连接串。容器内默认连本机库，宿主机可改环境变量。"""

from __future__ import annotations

import os


def libpq_dsn(dbname: str, application_name: str = "") -> str:
    host = os.environ.get("PGHOST", "127.0.0.1")
    port = os.environ.get("PGPORT", "5432")
    user = os.environ.get("PGUSER", "postgres")
    password = os.environ.get("PGPASSWORD")
    parts = [f"host={host}", f"port={port}", f"dbname={dbname}", f"user={user}"]
    if password:
        parts.append(f"password={password}")
    if application_name:
        parts.append(f"application_name={application_name}")
    return " ".join(parts)
