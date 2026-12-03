"""合成连接图：chain、star、cycle、tree。"""

from __future__ import annotations

import numpy as np


def _cards(n, rng, low=10.0, high=1.0e6):
    return np.exp(rng.uniform(np.log(low), np.log(high), size=n))


def _sel_matrix(n, edges, rng, low=1e-4, high=0.3):
    sel = np.ones((n, n), dtype=np.float64)
    for a, b in edges:
        value = float(np.exp(rng.uniform(np.log(low), np.log(high))))
        sel[a, b] = sel[b, a] = value
    np.fill_diagonal(sel, 1.0)
    return sel


def _tree_edges(n, rng):
    edges = []
    for node in range(1, n):
        parent = int(rng.integers(0, node))
        edges.append((parent, node))
    return edges


def make_instance(schema: str, n: int, seed: int):
    rng = np.random.default_rng(seed)
    schema = schema.lower()
    if schema == "chain":
        edges = [(i, i + 1) for i in range(n - 1)]
    elif schema == "star":
        edges = [(0, i) for i in range(1, n)]
    elif schema == "cycle":
        edges = [(i, (i + 1) % n) for i in range(n)]
    elif schema == "tree":
        edges = _tree_edges(n, rng)
    else:
        raise ValueError(schema)
    card = _cards(n, rng)
    sel = _sel_matrix(n, edges, rng)
    return {"schema": schema, "n": n, "seed": seed, "card": card.tolist(), "sel": sel.tolist(), "edges": edges}
