"""读取 JOB / CEB 查询目录。"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import sqlparse
from sqlparse.sql import Identifier, IdentifierList
from sqlparse.tokens import Keyword


def list_query_dirs(root: Path) -> list[Path]:
    dirs = [p for p in root.iterdir() if p.is_dir() and (p / "cardinalities.json").is_file()]

    def key(path: Path):
        digits = "".join(ch for ch in path.name if ch.isdigit())
        return int(digits) if digits else 10**9

    return sorted(dirs, key=key)


def load_query(directory: Path) -> dict:
    card = json.loads((directory / "cardinalities.json").read_text())
    sel = json.loads((directory / "selectivities.json").read_text())
    sql_files = sorted(directory.glob("*.sql"))
    if not sql_files:
        raise FileNotFoundError(directory)
    sql = sql_files[0].read_text()
    aliases = from_aliases(sql)
    return {
        "id": directory.name,
        "path": str(directory),
        "sql_name": sql_files[0].name,
        "sql": sql.strip(),
        "card": card,
        "sel": sel,
        "aliases": aliases,
        "n": len(card),
    }


def from_aliases(sql: str) -> list[str]:
    """只取 FROM 列表。sqlparse 把 WHERE 收成 Where 节点，不能靠 Keyword 判断停住。"""
    parsed = sqlparse.parse(sql)[0]
    seen_from = False
    aliases: list[str] = []
    for token in parsed.tokens:
        if not seen_from:
            if token.ttype is Keyword and token.value.upper() == "FROM":
                seen_from = True
            continue
        if type(token).__name__ == "Where" or token.ttype is Keyword:
            break
        if isinstance(token, IdentifierList):
            for ident in token.get_identifiers():
                aliases.append(ident.get_alias() or ident.get_real_name())
        elif isinstance(token, Identifier):
            aliases.append(token.get_alias() or token.get_real_name())
    return [alias for alias in aliases if alias]


def as_arrays(query: dict):
    card = np.asarray(query["card"], dtype=np.float64)
    sel = np.asarray(query["sel"], dtype=np.float64)
    return card, sel
