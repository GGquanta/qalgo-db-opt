"""经典基线：子集动态规划、贪心 GOO、排列遗传算法。"""

from __future__ import annotations

import numpy as np

from qaiadb.solvers.qubo_join import left_deep_cost, predicates_from_selectivity, selectivity_of


def _append_card(prev_card, prev_members, rel, card, sel) -> float:
    factor = 1.0
    for earlier in prev_members:
        factor *= float(sel[earlier, rel])
    return prev_card * float(card[rel]) * factor


def dp_left_deep(card, sel, max_n: int = 18):
    """精确 left-deep。状态是子集，转移是追加一张表。"""
    card = np.asarray(card, dtype=np.float64)
    sel = np.asarray(sel, dtype=np.float64)
    n = int(card.shape[0])
    if n > max_n:
        return None
    size = 1 << n
    best_cost = np.full(size, np.inf)
    best_card = np.zeros(size)
    parent = np.full(size, -1, dtype=np.int16)
    for i in range(n):
        mask = 1 << i
        best_cost[mask] = 0.0
        best_card[mask] = card[i]
        parent[mask] = i
    for mask in range(size):
        if parent[mask] < 0:
            continue
        members = [b for b in range(n) if mask & (1 << b)]
        for rel in range(n):
            bit = 1 << rel
            if mask & bit:
                continue
            new_card = _append_card(best_card[mask], members, rel, card, sel)
            new_cost = best_cost[mask] + new_card
            nxt = mask | bit
            if new_cost < best_cost[nxt]:
                best_cost[nxt] = new_cost
                best_card[nxt] = new_card
                parent[nxt] = rel
    full = size - 1
    if not np.isfinite(best_cost[full]):
        return None
    order = []
    mask = full
    while mask:
        rel = int(parent[mask])
        order.append(rel)
        mask ^= 1 << rel
    order.reverse()
    return order, float(best_cost[full])


def goo(card, sel):
    """从最小表出发，每步在相邻表中选中间结果最小的追加。"""
    card = np.asarray(card, dtype=np.float64)
    sel = np.asarray(sel, dtype=np.float64)
    n = int(card.shape[0])
    neighbors = []
    for i in range(n):
        neighbors.append([j for j in range(n) if i != j and abs(sel[i, j] - 1.0) > 1e-12])
    start = int(np.argmin(card))
    order = [start]
    seen = {start}
    prev_card = float(card[start])
    while len(order) < n:
        frontier = []
        for rel in order:
            for nxt in neighbors[rel]:
                if nxt not in seen:
                    frontier.append(nxt)
        pool = list(set(frontier)) if frontier else [i for i in range(n) if i not in seen]
        best_rel = None
        best_card = None
        for rel in pool:
            new_card = _append_card(prev_card, order, rel, card, sel)
            if best_card is None or new_card < best_card:
                best_card = new_card
                best_rel = rel
        order.append(int(best_rel))
        seen.add(int(best_rel))
        prev_card = float(best_card)
    pred, pred_sel = predicates_from_selectivity(sel)
    return order, left_deep_cost(order, card, pred, pred_sel)


def geqo_permute(card, sel, *, population=40, generations=40, seed=0):
    """以 C_out 为适应度的排列遗传算法，用作 GEQO 风格的经典对照。"""
    rng = np.random.default_rng(seed)
    card = [float(x) for x in card]
    sel = np.asarray(sel, dtype=np.float64)
    pred, pred_sel = predicates_from_selectivity(sel)
    n = len(card)

    def cost_of(order):
        return left_deep_cost(order, card, pred, pred_sel)

    pop = [rng.permutation(n).tolist() for _ in range(population)]
    pop[0] = goo(card, sel)[0]
    fitness = [cost_of(p) for p in pop]

    def crossover(a, b):
        i, j = sorted(rng.integers(0, n, size=2).tolist())
        child = [None] * n
        child[i:j] = a[i:j]
        used = set(a[i:j])
        pos = j % n
        for gene in b[j:] + b[:j]:
            if gene in used:
                continue
            while child[pos] is not None:
                pos = (pos + 1) % n
            child[pos] = gene
            pos = (pos + 1) % n
        return child

    for _ in range(generations):
        rank = np.argsort(fitness)
        elite = [pop[int(i)] for i in rank[: max(2, population // 5)]]
        new_pop = list(elite)
        while len(new_pop) < population:
            parents = rng.choice(len(elite), size=2, replace=False)
            child = crossover(elite[int(parents[0])], elite[int(parents[1])])
            if rng.random() < 0.4:
                x, y = rng.integers(0, n, size=2)
                child[int(x)], child[int(y)] = child[int(y)], child[int(x)]
            new_pop.append(child)
        pop = new_pop
        fitness = [cost_of(p) for p in pop]
    best = int(np.argmin(fitness))
    return pop[best], float(fitness[best])
