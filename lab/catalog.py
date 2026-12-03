"""把 JOB / CEB 原文、基数和已记录的连接顺序写成驾驶舱目录。"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path

import sqlparse
from sqlparse.sql import Identifier, IdentifierList
from sqlparse.tokens import Keyword

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
REPORTS = ROOT / "reports"
SCHEMA_SQL = ROOT / "schema" / "imdb.sql"
DATA = REPO / "cockpit" / "public" / "data"

# 装载 imdb.tgz 时 COPY 的行数。title、movie_link、role_type、kind_type 已用 count(*) 核对。
ROW_COUNTS = {
    "aka_name": 901343,
    "aka_title": 361472,
    "cast_info": 36244344,
    "char_name": 3140339,
    "comp_cast_type": 4,
    "company_name": 234997,
    "company_type": 4,
    "complete_cast": 135086,
    "info_type": 113,
    "keyword": 134170,
    "kind_type": 7,
    "link_type": 18,
    "movie_companies": 2609129,
    "movie_info": 14835720,
    "movie_info_idx": 1380035,
    "movie_keyword": 4523930,
    "movie_link": 29997,
    "name": 4167491,
    "person_info": 2963664,
    "role_type": 12,
    "title": 2528312,
}

# 基准使用的引用列。装入库里没有声明 FOREIGN KEY，图上按这些列连线。
FOREIGN_KEYS = [
    ("aka_name", "person_id", "name", "id"),
    ("aka_title", "movie_id", "title", "id"),
    ("aka_title", "kind_id", "kind_type", "id"),
    ("cast_info", "person_id", "name", "id"),
    ("cast_info", "movie_id", "title", "id"),
    ("cast_info", "person_role_id", "char_name", "id"),
    ("cast_info", "role_id", "role_type", "id"),
    ("complete_cast", "movie_id", "title", "id"),
    ("complete_cast", "subject_id", "comp_cast_type", "id"),
    ("complete_cast", "status_id", "comp_cast_type", "id"),
    ("movie_companies", "movie_id", "title", "id"),
    ("movie_companies", "company_id", "company_name", "id"),
    ("movie_companies", "company_type_id", "company_type", "id"),
    ("movie_info", "movie_id", "title", "id"),
    ("movie_info", "info_type_id", "info_type", "id"),
    ("movie_info_idx", "movie_id", "title", "id"),
    ("movie_info_idx", "info_type_id", "info_type", "id"),
    ("movie_keyword", "movie_id", "title", "id"),
    ("movie_keyword", "keyword_id", "keyword", "id"),
    ("movie_link", "movie_id", "title", "id"),
    ("movie_link", "linked_movie_id", "title", "id"),
    ("movie_link", "link_type_id", "link_type", "id"),
    ("person_info", "person_id", "name", "id"),
    ("person_info", "info_type_id", "info_type", "id"),
]

# 固定坐标，避免每次打开图的位置跳动。
POSITIONS = {
    "kind_type": (40, 36),
    "info_type": (170, 36),
    "keyword": (300, 36),
    "company_type": (430, 36),
    "comp_cast_type": (560, 36),
    "role_type": (690, 36),
    "link_type": (820, 36),
    "aka_title": (40, 180),
    "movie_info": (170, 180),
    "movie_info_idx": (300, 180),
    "title": (450, 168),
    "movie_keyword": (600, 180),
    "movie_companies": (730, 180),
    "movie_link": (860, 180),
    "char_name": (40, 340),
    "aka_name": (170, 340),
    "name": (320, 328),
    "cast_info": (480, 340),
    "person_info": (640, 340),
    "company_name": (790, 340),
    "complete_cast": (450, 470),
}

EXPLAIN_QUERIES = ("q7", "q21", "q24", "q27", "q45", "q46", "q47")
GATE_ORDER = ("missing", "short", "hint", "signature", "goo", "slow", "passed")


def workload_root() -> Path:
    env = os.environ.get("WORKLOAD_ROOT")
    candidates = []
    if env:
        candidates.append(Path(env))
    candidates.append(REPO / "third_party" / "VLDB26-QDBO" / "workloads" / "join_ordering")
    for path in candidates:
        if (path / "JOB").is_dir():
            return path
    raise FileNotFoundError("找不到 JOB/CEB 工作负载")


def data_dir() -> Path:
    return Path(os.environ.get("COCKPIT_DATA", str(DATA)))


def load_jsonl(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            rows.append(json.loads(line))
    return rows


def latest_methods(path: Path) -> dict[str, dict[str, dict]]:
    found: dict[str, dict[str, dict]] = {}
    for row in load_jsonl(path):
        query = row.get("query")
        method = row.get("method")
        if not isinstance(query, str) or not isinstance(method, str):
            continue
        found.setdefault(query, {})[method] = row
    return found


def relations(sql: str) -> list[dict]:
    """FROM 列表里的基表和别名，停在 WHERE 之前。"""
    parsed = sqlparse.parse(sql)[0]
    seen_from = False
    found: list[dict] = []
    for token in parsed.tokens:
        if not seen_from:
            if token.ttype is Keyword and token.value.upper() == "FROM":
                seen_from = True
            continue
        if type(token).__name__ == "Where" or token.ttype is Keyword:
            break
        idents: list[Identifier] = []
        if isinstance(token, IdentifierList):
            idents.extend(token.get_identifiers())
        elif isinstance(token, Identifier):
            idents.append(token)
        for ident in idents:
            table = ident.get_real_name()
            alias = ident.get_alias() or table
            if table and alias:
                found.append({"table": table, "alias": alias})
    return found


def predicates(sel: list[list[float]]) -> list[dict]:
    found = []
    n = len(sel)
    for i in range(n):
        for j in range(i + 1, n):
            value = float(sel[i][j])
            if abs(value - 1.0) > 1e-12:
                found.append({"i": i, "j": j, "sel": value})
    return found


def left_deep_steps(order: list[int], card: list[float], preds: list[dict]) -> list[dict]:
    """C_out。首表基数不计入累计代价。"""
    if len(order) <= 1:
        return []
    index = {(item["i"], item["j"]): item["sel"] for item in preds}
    previous = float(card[order[0]])
    total = 0.0
    steps = [{"index": order[0], "intermediate": previous, "cout": 0.0}]
    for pos in range(1, len(order)):
        new_rel = order[pos]
        factor = 1.0
        for earlier in order[:pos]:
            forward = index.get((earlier, new_rel))
            reverse = index.get((new_rel, earlier))
            if forward is not None:
                factor *= forward
            elif reverse is not None:
                factor *= reverse
        previous = previous * float(card[new_rel]) * factor
        total += previous
        steps.append({"index": new_rel, "intermediate": previous, "cout": total})
    return steps


def qubo_shape(n_rel: int, n_pred: int) -> dict:
    join_steps = max(n_rel - 2, 0)
    if join_steps < 1:
        return {"R": n_rel, "P": n_pred, "J": join_steps, "S": 0, "V": 0, "PRED": 0, "SLACK": 0}
    slack = int(math.floor(math.log2(0.63 / 0.01))) + 1
    return {
        "R": n_rel,
        "P": n_pred,
        "J": join_steps,
        "S": slack,
        "V": n_rel * join_steps,
        "PRED": n_pred * join_steps,
        "SLACK": slack * join_steps,
    }


def speed_of(default_ms: float, row: dict) -> float:
    recorded = row.get("speedup")
    if isinstance(recorded, (int, float)) and not isinstance(recorded, bool):
        return float(recorded)
    exec_ms = row.get("exec_ms")
    if isinstance(exec_ms, (int, float)) and exec_ms > 0 and default_ms > 0:
        return default_ms / float(exec_ms)
    return 0.0


def assign_gate(methods: dict[str, dict] | None) -> str:
    """一条查询只进一闸，优先级与参与规则一致。"""
    methods = methods or {}
    default = methods.get("default") or {}
    exec_ms = default.get("exec_ms")
    if (not default) or default.get("timed_out") or not isinstance(exec_ms, (int, float)) or exec_ms <= 0:
        return "missing"
    if exec_ms < 10:
        return "short"
    others = [row for name, row in methods.items() if name != "default"]
    if any(row.get("participates") for row in others):
        return "passed"
    hinted = [row for row in others if row.get("hint_ok")]
    if not hinted:
        return "hint"

    def ready(row: dict) -> bool:
        return row.get("same_result") is True and speed_of(float(exec_ms), row) >= 0.8

    goo_ready = [row for row in hinted if ready(row) and row.get("same_goo")]
    other_ready = [row for row in hinted if ready(row) and not row.get("same_goo")]
    if goo_ready and not other_ready:
        return "goo"
    non_goo = [row for row in hinted if not row.get("same_goo")]
    if not non_goo:
        return "goo"
    best = max(non_goo, key=lambda row: speed_of(float(exec_ms), row))
    if speed_of(float(exec_ms), best) < 0.8:
        return "slow"
    if best.get("same_result") is not True:
        return "signature"
    return "slow"


def gate_counts(grouped: dict[str, dict[str, dict]], query_ids: list[str]) -> dict:
    counts = {name: 0 for name in GATE_ORDER}
    for query_id in query_ids:
        counts[assign_gate(grouped.get(query_id))] += 1
    counts["total"] = len(query_ids)
    return counts


def leading(aliases: list[str], order: list[int] | None) -> str | None:
    if not order:
        return None
    names = [aliases[index] for index in order]
    return "/*+\n    Leading (" + " ".join(names) + ")\n*/"


def parse_schema(sql: str) -> list[dict]:
    tables = []
    current = None
    for raw in sql.splitlines():
        line = raw.strip()
        if line.startswith("CREATE TABLE "):
            name = line.split()[2]
            current = {"name": name, "columns": []}
            tables.append(current)
            continue
        if current is None:
            continue
        if line.startswith(");"):
            current = None
            continue
        if not line or line.startswith("--"):
            continue
        body = line.rstrip(",")
        parts = body.split()
        if len(parts) < 2:
            continue
        column = parts[0]
        primary = "PRIMARY KEY" in body
        rest = body[len(column):].strip()
        type_name = rest.split(" NOT ")[0].split(" PRIMARY")[0].strip()
        current["columns"].append(
            {
                "name": column,
                "type": type_name,
                "primary": primary,
                "nullable": (not primary) and ("NOT NULL" not in body),
            }
        )
    return tables


def compact_method(row: dict) -> dict:
    order = row.get("order")
    return {
        "name": row.get("method"),
        "order": [int(item) for item in order] if order else None,
        "exec_ms": row.get("exec_ms"),
        "planning_ms": row.get("planning_ms"),
        "solver_ms": row.get("solver_ms"),
        "hint_ok": row.get("hint_ok"),
        "same_goo": bool(row.get("same_goo")),
        "same_result": row.get("same_result"),
        "speedup": row.get("speedup"),
        "participates": bool(row.get("participates")),
    }


def played(methods: list[dict]) -> dict | None:
    ordered = [item for item in methods if item.get("order")]
    winners = [item for item in ordered if item.get("participates")]
    pool = winners or ordered
    if not pool:
        return None
    if winners:
        return min(winners, key=lambda item: item.get("exec_ms") or 1e18)
    return max(ordered, key=lambda item: item.get("speedup") or 0)


def list_query_dirs(root: Path) -> list[Path]:
    dirs = [path for path in root.iterdir() if path.is_dir() and (path / "cardinalities.json").is_file()]

    def key(path: Path):
        digits = "".join(ch for ch in path.name if ch.isdigit())
        return int(digits) if digits else 10**9

    return sorted(dirs, key=key)


def load_query_dir(directory: Path) -> dict:
    card = json.loads((directory / "cardinalities.json").read_text(encoding="utf-8"))
    sel = json.loads((directory / "selectivities.json").read_text(encoding="utf-8"))
    sql_path = sorted(directory.glob("*.sql"))[0]
    sql = sql_path.read_text(encoding="utf-8").strip()
    rels = relations(sql)
    return {
        "id": directory.name,
        "sql_name": sql_path.name,
        "sql": sql,
        "relations": rels,
        "aliases": [item["alias"] for item in rels],
        "tables": [item["table"] for item in rels],
        "card": [float(item) for item in card],
        "predicates": predicates(sel),
    }


def replay_orders() -> dict[str, dict]:
    path = REPORTS / "hybrid_router_replay.json"
    if not path.is_file():
        return {}
    report = json.loads(path.read_text(encoding="utf-8"))
    found = {}
    for row in report.get("rows") or []:
        order = row.get("order")
        if not order or not row.get("query"):
            continue
        found[row["query"]] = {
            "method": row.get("method"),
            "label": row.get("label"),
            "order": [int(item) for item in order],
            "default_ms": row.get("default_ms"),
            "exec_ms": row.get("exec_ms"),
            "solver_ms": row.get("solver_ms"),
            "speedup": row.get("speedup"),
            "route": row.get("route"),
        }
    return found


def build_queries(benchmark: str, grouped: dict[str, dict[str, dict]], replay: dict[str, dict] | None = None) -> list[dict]:
    root = workload_root() / benchmark
    queries = []
    for directory in list_query_dirs(root):
        loaded = load_query_dir(directory)
        methods_raw = grouped.get(loaded["id"], {})
        default = methods_raw.get("default") or {}
        methods = [compact_method(row) for name, row in methods_raw.items() if name != "default"]
        methods.sort(key=lambda item: item["name"] or "")
        choice = played(methods)
        remembered = (replay or {}).get(loaded["id"]) if benchmark == "JOB" else None
        order = remembered["order"] if remembered else (choice["order"] if choice else None)
        played_name = remembered["method"] if remembered else (choice["name"] if choice else None)
        queries.append(
            {
                "benchmark": benchmark,
                "id": loaded["id"],
                "sql_name": loaded["sql_name"],
                "sql": loaded["sql"],
                "relations": loaded["relations"],
                "aliases": loaded["aliases"],
                "tables": loaded["tables"],
                "card": loaded["card"],
                "predicates": loaded["predicates"],
                "qubo": qubo_shape(len(loaded["aliases"]), len(loaded["predicates"])),
                "default_ms": default.get("exec_ms"),
                "planning_ms": default.get("planning_ms"),
                "timed_out": bool(default.get("timed_out")),
                "gate": assign_gate(methods_raw),
                "played": played_name,
                "order": order,
                "replay": remembered,
                "leading": leading(loaded["aliases"], order),
                "methods": methods,
                "explain": None,
            }
        )
    return queries


def build_schema(queries: list[dict]) -> dict:
    tables = parse_schema(SCHEMA_SQL.read_text(encoding="utf-8"))
    known = {table["name"] for table in tables}
    for source, column, target, target_column in FOREIGN_KEYS:
        if source not in known or target not in known:
            raise SystemExit(f"外键表不在 schema 里：{source} -> {target}")
        columns = {item["name"] for item in next(table for table in tables if table["name"] == source)["columns"]}
        if column not in columns:
            raise SystemExit(f"{source}.{column} 不在 schema 里")
    usage = {name: {"JOB": 0, "CEB": 0} for name in known}
    for query in queries:
        for table in set(query["tables"]):
            if table in usage:
                usage[table][query["benchmark"]] += 1
    for table in tables:
        name = table["name"]
        x, y = POSITIONS[name]
        table["x"] = x
        table["y"] = y
        table["rows"] = ROW_COUNTS[name]
        table["used_by"] = usage[name]
    return {
        "source": "gregrahn/join-order-benchmark schema.sql",
        "rows_source": "imdb.tgz 装载时的 COPY 行数",
        "fk_note": "库内没有声明外键。连线是基准查询使用的引用列。",
        "tables": tables,
        "foreign_keys": [
            {"from": source, "column": column, "to": target, "to_column": target_column}
            for source, column, target, target_column in FOREIGN_KEYS
        ],
    }


def simplify_plan(payload) -> dict | None:
    if isinstance(payload, list):
        if not payload:
            return None
        payload = payload[0]
    node = payload.get("Plan", payload) if isinstance(payload, dict) else None
    if not isinstance(node, dict):
        return None

    def walk(plan: dict) -> dict:
        return {
            "node": plan.get("Node Type"),
            "alias": plan.get("Alias"),
            "relation": plan.get("Relation Name"),
            "children": [walk(child) for child in plan.get("Plans") or []],
        }

    return walk(node)


def attach_explains(queries: list[dict]) -> None:
    """给冻结六条和 q21 抓一份不执行的计划。连不上库就跳过。"""
    try:
        import psycopg2
    except ImportError:
        return
    host = os.environ.get("PGHOST", "127.0.0.1")
    port = os.environ.get("PGPORT", "5433")
    user = os.environ.get("PGUSER", "postgres")
    wanted = {(item["benchmark"], item["id"]): item for item in queries if item["benchmark"] == "JOB" and item["id"] in EXPLAIN_QUERIES}
    if not wanted:
        return
    try:
        conn = psycopg2.connect(f"host={host} port={port} dbname=imdb user={user}")
    except Exception:
        return
    conn.autocommit = True
    try:
        with conn.cursor() as cur:
            cur.execute("LOAD 'pg_hint_plan'")
            cur.execute("SET pg_hint_plan.enable_hint = on")
            cur.execute("SET geqo_threshold = 18")
            cur.execute("SET join_collapse_limit = 64")
            cur.execute("SET from_collapse_limit = 64")
            for item in wanted.values():
                if not item.get("leading"):
                    continue
                hinted = item["leading"] + "\n" + item["sql"]
                try:
                    cur.execute("EXPLAIN (FORMAT JSON) " + hinted)
                    raw = cur.fetchone()[0]
                    if isinstance(raw, str):
                        raw = json.loads(raw)
                    item["explain"] = simplify_plan(raw)
                except Exception as exc:
                    conn.rollback()
                    item["explain_error"] = type(exc).__name__
    finally:
        conn.close()


def build_catalog() -> dict:
    job_methods = latest_methods(REPORTS / "job_participation_exec.jsonl")
    ceb_methods = latest_methods(REPORTS / "ceb_participation_exec.jsonl")
    remembered = replay_orders()
    queries = build_queries("JOB", job_methods, remembered) + build_queries("CEB", ceb_methods)
    if os.environ.get("SKIP_EXPLAIN") != "1":
        attach_explains(queries)
    job_ids = [item["id"] for item in queries if item["benchmark"] == "JOB"]
    ceb_ids = [item["id"] for item in queries if item["benchmark"] == "CEB"]
    return {
        "workload": "VLDB26-QDBO 6a7391da313e4052937e3d33c5d53e5269ec9ab8",
        "cost_model": "C_out：首表基数不计，其后每步用基数与选择率累乘。这是 QUBO 的基数模型，不是 PostgreSQL 的代价。",
        "queries": queries,
        "gates": {
            "JOB": gate_counts(job_methods, job_ids),
            "CEB": gate_counts(ceb_methods, ceb_ids),
        },
    }


def write_catalog(catalog: dict | None = None, schema: dict | None = None) -> tuple[Path, Path]:
    catalog = catalog if catalog is not None else build_catalog()
    schema = schema if schema is not None else build_schema(catalog["queries"])
    target = data_dir()
    target.mkdir(parents=True, exist_ok=True)
    catalog_path = target / "catalog.json"
    schema_path = target / "schema.json"
    catalog_path.write_text(json.dumps(catalog, ensure_ascii=False) + "\n", encoding="utf-8")
    schema_path.write_text(json.dumps(schema, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return catalog_path, schema_path


def main() -> int:
    catalog_path, schema_path = write_catalog()
    print(catalog_path)
    print(schema_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
