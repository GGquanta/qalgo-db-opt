"""真实前缀基数：输出行数 + 未过滤内侧探测工作量。"""

from __future__ import annotations

from itertools import permutations

import numpy as np

from src.instance import JoinInstance

EDGES: dict[tuple[int, int], tuple[str, str]] = {
    (0, 1): ("id", "dim_id"),
    (1, 2): ("k", "k"),
    (2, 3): ("id", "fk"),
    (3, 4): ("id", "fk"),
    (4, 5): ("id", "fk"),
}


def join_adjacent(a: int, b: int) -> bool:
    return tuple(sorted((a, b))) in set(EDGES)


def is_connected_order(order: tuple[int, ...]) -> bool:
    present = {order[0]}
    for j in order[1:]:
        if not any(join_adjacent(t, j) for t in present):
            return False
        present.add(j)
    return True


def _col(tables: dict, t: int, name: str) -> np.ndarray:
    return np.asarray(tables[f"t{t}"][name])


def _weighted_eq_join(
    keys_a: np.ndarray,
    m_a: np.ndarray,
    keys_b: np.ndarray,
    m_b: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, float, int, np.ndarray]:
    nkey = int(max(int(keys_a.max(initial=0)), int(keys_b.max(initial=0)))) + 1
    c_a = np.bincount(keys_a, weights=m_a, minlength=nkey)
    c_b = np.bincount(keys_b, weights=m_b, minlength=nkey)
    out = float(np.dot(c_a, c_b))
    return m_a * c_b[keys_a], m_b * c_a[keys_b], out, nkey, c_a


class CardEngine:
    def __init__(self, tables: dict[str, dict[str, np.ndarray]], inst: JoinInstance):
        self.tables = tables
        self.inst = inst
        self._cost_cache: dict[tuple[int, ...], float] = {}
        self._prefix_cache: dict[tuple[int, ...], list[float]] = {}
        self._work_cache: dict[tuple[int, ...], list[float]] = {}
        self.n_rows = {
            i: int(len(tables[inst.names[i]]["id"])) for i in range(inst.n)
        }
        self.status1 = _col(tables, 1, "status") == 1
        self.start_card = [float(self.n_rows[i]) for i in range(inst.n)]
        self.start_card[1] = float(int(self.status1.sum()))
        self._raw_hist: dict[tuple[int, str], np.ndarray] = {}

    def _init_mult(self, t: int) -> np.ndarray:
        if t == 1:
            return self.status1.astype(np.float64)
        return np.ones(self.n_rows[t], dtype=np.float64)

    def _keys(self, t: int, col: str) -> np.ndarray:
        return _col(self.tables, t, col).astype(np.int64)

    def _raw_key_hist(self, t: int, col: str, nkey: int) -> np.ndarray:
        key = (t, col)
        hist = self._raw_hist.get(key)
        need = nkey
        if hist is None:
            keys = self._keys(t, col)
            hist = np.bincount(keys, minlength=max(need, int(keys.max(initial=0)) + 1))
            self._raw_hist[key] = hist
        if len(hist) < need:
            hist = np.pad(hist, (0, need - len(hist)))
            self._raw_hist[key] = hist
        return hist[:need]

    def _edge_keys(self, a: int, b: int) -> tuple[np.ndarray, np.ndarray, str, str]:
        lo, hi = (a, b) if a < b else (b, a)
        ca, cb = EDGES[(lo, hi)]
        if a == lo:
            return self._keys(a, ca), self._keys(b, cb), ca, cb
        return self._keys(a, cb), self._keys(b, ca), cb, ca

    def _scale_descendants(self, m: dict[int, np.ndarray], old2: np.ndarray) -> None:
        if 2 not in m:
            return
        scale = np.divide(m[2], np.maximum(old2, 1e-18))
        if 3 in m:
            fk3 = self._keys(3, "fk")
            old3 = m[3].copy()
            m[3] = m[3] * scale[fk3]
            if 4 in m:
                fk4 = self._keys(4, "fk")
                ratio3 = np.divide(m[3], np.maximum(old3, 1e-18))
                old4 = m[4].copy()
                m[4] = m[4] * ratio3[fk4]
                if 5 in m:
                    fk5 = self._keys(5, "fk")
                    ratio4 = np.divide(m[4], np.maximum(old4, 1e-18))
                    m[5] = m[5] * ratio4[fk5]
        if 0 in m and 1 in m:
            dim = self._keys(1, "dim_id")
            m[0] = np.bincount(dim, weights=m[1], minlength=self.n_rows[0]).astype(np.float64)

    def prefix_work(self, order: tuple[int, ...]) -> tuple[list[float], list[float]]:
        hit_s = self._prefix_cache.get(order)
        hit_w = self._work_cache.get(order)
        if hit_s is not None and hit_w is not None:
            return hit_s, hit_w
        sizes: list[float] = []
        works: list[float] = []
        present: set[int] = set()
        m: dict[int, np.ndarray] = {}
        for t in order:
            m[t] = self._init_mult(t)
            neighbors = [u for u in present if join_adjacent(u, t)]
            if not present:
                n_first = float(m[t].sum())
                sizes.append(n_first)
                works.append(n_first)
            elif not neighbors:
                n_old = sizes[-1]
                n_add = float(m[t].sum())
                for u in present:
                    m[u] = m[u] * n_add
                m[t] = m[t] * n_old
                sizes.append(n_old * n_add)
                works.append(n_old * n_add)
            else:
                probe = 0.0
                out = 0.0
                for u in neighbors:
                    ka, kb, _ca, cb = self._edge_keys(u, t)
                    old2 = m[2].copy() if 2 in m else None
                    m[u], m[t], out, nkey, c_u = _weighted_eq_join(ka, m[u], kb, m[t])
                    raw_t = self._raw_key_hist(t, cb, nkey)
                    probe = float(np.dot(c_u, raw_t[:nkey]))
                    if old2 is not None and {u, t} == {1, 2}:
                        self._scale_descendants(m, old2)
                sizes.append(float(m[t].sum()))
                works.append(max(probe, out, float(m[t].sum())))
            present.add(t)
        self._prefix_cache[order] = sizes
        self._work_cache[order] = works
        return sizes, works

    def prefix_card(self, order: tuple[int, ...]) -> list[float]:
        return self.prefix_work(order)[0]

    def plan_cost(self, order: tuple[int, ...]) -> float:
        c = self._cost_cache.get(order)
        if c is None:
            _, works = self.prefix_work(order)
            c = float(sum(works))
            self._cost_cache[order] = c
        return c

    def dp_best_order(self) -> tuple[tuple[int, ...], float]:
        best: tuple[int, ...] | None = None
        best_c = float("inf")
        for perm in permutations(range(self.inst.n)):
            c = self.plan_cost(perm)
            if c < best_c:
                best_c = c
                best = perm
        assert best is not None
        return best, best_c


def plan_cost(order: tuple[int, ...], engine: CardEngine) -> float:
    return engine.plan_cost(order)


def dp_best_order(engine: CardEngine) -> tuple[tuple[int, ...], float]:
    return engine.dp_best_order()
