"""openGauss 与达梦的 hint 方言。

openGauss 沿用 PostgreSQL 协议，hint 关键字为 leading。
达梦适配器只生成 ORDER / USE_NL 文本，并解析计划字符串，不建立连接。
"""

from __future__ import annotations

from qaiadb.adapters.postgres import PostgresAdapter, leaf_aliases


class OpenGaussAdapter(PostgresAdapter):
    name = "opengauss"

    def __init__(self, dsn: str):
        # openGauss 不一定提供 pg_hint_plan，hint 由优化器直接识别。
        import psycopg2

        self.dsn = dsn
        self.conn = psycopg2.connect(dsn)
        self.conn.autocommit = True

    def hint_leading(self, aliases: list[str]) -> str:
        body = " ".join(aliases)
        return f"/*+ leading({body}) */"


class DamengAdapter:
    """达梦 DM8 的 hint 生成与计划文本核验。连接由后续环境注入。"""

    name = "dameng"

    def hint_leading(self, aliases: list[str]) -> str:
        body = " ".join(aliases)
        return f"/*+ ORDER({body}) */"

    def hint_with_methods(self, aliases: list[str], method: str = "USE_NL") -> str:
        pairs = []
        for i in range(len(aliases) - 1):
            pairs.append(f"{method}({aliases[i]} {aliases[i + 1]})")
        body = " ".join([f"ORDER({' '.join(aliases)})", *pairs])
        return f"/*+ {body} */"

    def verify_plan_text(self, plan_text: str, aliases: list[str]) -> dict:
        upper = plan_text.upper()
        positions = []
        missing = []
        for alias in aliases:
            pos = upper.find(alias.upper())
            if pos < 0:
                missing.append(alias)
            else:
                positions.append(pos)
        monotonic = positions == sorted(positions) and not missing
        return {
            "missing": missing,
            "order_monotonic_in_text": monotonic,
            "note": "达梦对无法识别的 hint 静默忽略，必须对照计划文本。",
        }


__all__ = ["OpenGaussAdapter", "DamengAdapter", "leaf_aliases"]
