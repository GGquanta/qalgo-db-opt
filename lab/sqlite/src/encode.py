"""left-deep 位置分配 QUBO，目标用真实前缀基数。"""

from __future__ import annotations

from typing import Any

import numpy as np

from src.cost import CardEngine
from src.instance import JoinInstance


def qubo_energy(x: np.ndarray, h: np.ndarray, Q: np.ndarray) -> float:
    x = x.astype(float)
    return float(h @ x + x @ Q @ x)


def qubo_to_ising(h: np.ndarray, Q: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    qs = 0.5 * (np.asarray(Q, dtype=np.float64) + np.asarray(Q, dtype=np.float64).T)
    hv = np.asarray(h, dtype=np.float64)
    j = 0.5 * qs
    np.fill_diagonal(j, 0.0)
    hi = -0.5 * hv - 0.5 * (qs @ np.ones(hv.shape[0]))
    return j, hi


def ising_energy(spins: np.ndarray, J: np.ndarray, h: np.ndarray | None = None) -> float:
    s = spins.astype(float)
    e = 0.5 * s @ J @ s
    if h is not None:
        e += h @ s
    return float(e)


def spins_to_binary(spins: np.ndarray) -> np.ndarray:
    return ((1 - spins) / 2).astype(int)


def binary_to_spins(x: np.ndarray) -> np.ndarray:
    return (1 - 2 * x).astype(int)


def var_index(table: int, pos: int, n: int) -> int:
    return table * n + pos


def _add_eq_one(h: np.ndarray, Q: np.ndarray, idxs: list[int], lam: float) -> None:
    for a, i in enumerate(idxs):
        h[i] += lam * (1.0 - 2.0)
        for j in idxs[a + 1 :]:
            Q[i, j] += lam
            Q[j, i] += lam


def pair_cost(i: int, j: int, engine: CardEngine) -> float:
    return float(np.log1p(engine.plan_cost((i, j))))


def build_qubo(
    inst: JoinInstance,
    engine: CardEngine,
    lam: float = 400.0,
) -> tuple[np.ndarray, np.ndarray, dict[str, Any]]:
    n = inst.n
    nv = n * n
    h = np.zeros(nv, dtype=np.float64)
    Q = np.zeros((nv, nv), dtype=np.float64)
    start = engine.start_card

    for i in range(n):
        _add_eq_one(h, Q, [var_index(i, p, n) for p in range(n)], lam)
    for p in range(n):
        _add_eq_one(h, Q, [var_index(i, p, n) for i in range(n)], lam)

    for p in range(n - 1):
        for i in range(n):
            for j in range(n):
                if i == j:
                    continue
                a = var_index(i, p, n)
                b = var_index(j, p + 1, n)
                c = pair_cost(i, j, engine)
                Q[a, b] += 0.5 * c
                Q[b, a] += 0.5 * c

    meta = {"n": n, "n_vars": nv, "lam": lam, "start_card": start}
    return h, Q, meta
