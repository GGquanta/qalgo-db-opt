"""索引选择：预算约束 QUBO、0-1 背包与 QAIA。"""

from __future__ import annotations

import math

import dimod
import numpy as np

from qaiadb.samplers.qaia import sample_ising


def pair_matrix(n: int, interactions) -> np.ndarray:
    """上三角交互。对称矩阵只取 i < j 的一侧，避免加两次。"""
    matrix = np.zeros((n, n), dtype=np.float64)
    if interactions is None:
        return matrix
    src = np.asarray(interactions, dtype=np.float64)
    if src.shape != (n, n):
        raise ValueError(f"interactions shape {src.shape} != {(n, n)}")
    matrix[:, :] = np.triu(src, 1)
    return matrix


def captured_savings(chosen, meta) -> float:
    """单利润加上已选索引对的交互。"""
    total = float(sum(meta["profits"][i] for i in chosen))
    interactions = meta.get("interactions")
    if interactions is None:
        return total
    picked = list(chosen)
    for a in range(len(picked)):
        for b in range(a + 1, len(picked)):
            i, j = picked[a], picked[b]
            if i > j:
                i, j = j, i
            total += float(interactions[i, j])
    return float(total)


def build_interaction_qubo(profits, interactions, weights, budget: float):
    """可加背包加上成对交互。交互为负表示两个索引一起选时利润被重复计算。"""
    profits = [float(p) for p in profits]
    weights = [int(math.ceil(float(w))) for w in weights]
    n = len(profits)
    couples = pair_matrix(n, interactions)
    cap = int(math.ceil(float(budget)))
    m = max(1, math.ceil(math.log2(cap + 1)))
    positive = sum(max(0.0, p) for p in profits)
    positive += float(np.sum(np.maximum(couples, 0.0)))
    penalty = max(1.0, 2.0 * positive + 1.0)
    coeffs = weights + [2**j for j in range(m)]
    total = n + m
    linear = {}
    quad = {}
    for k, a in enumerate(coeffs):
        linear[k] = penalty * (a * a - 2 * cap * a) - (profits[k] if k < n else 0.0)
    for i in range(total):
        for j in range(i + 1, total):
            quad[(i, j)] = 2.0 * penalty * coeffs[i] * coeffs[j]
            if i < n and j < n:
                quad[(i, j)] -= float(couples[i, j])
    bqm = dimod.BinaryQuadraticModel(linear, quad, penalty * cap * cap, dimod.BINARY)
    meta = {
        "n": n,
        "slack": m,
        "budget": cap,
        "penalty": penalty,
        "weights": weights,
        "profits": profits,
        "interactions": couples,
    }
    return bqm, meta


def build_qubo(profits, weights, budget: float):
    profits = [float(p) for p in profits]
    weights = [int(math.ceil(float(w))) for w in weights]
    n = len(profits)
    cap = int(math.ceil(float(budget)))
    m = max(1, math.ceil(math.log2(cap + 1)))
    positive = sum(max(0.0, p) for p in profits)
    penalty = max(1.0, 2.0 * positive + 1.0)
    coeffs = weights + [2**j for j in range(m)]
    total = n + m
    linear = {}
    quad = {}
    for k, a in enumerate(coeffs):
        linear[k] = penalty * (a * a - 2 * cap * a) - (profits[k] if k < n else 0.0)
    for i in range(total):
        for j in range(i + 1, total):
            quad[(i, j)] = 2.0 * penalty * coeffs[i] * coeffs[j]
    bqm = dimod.BinaryQuadraticModel(linear, quad, penalty * cap * cap, dimod.BINARY)
    meta = {"n": n, "slack": m, "budget": cap, "penalty": penalty, "weights": weights, "profits": profits}
    return bqm, meta


def decode_selection(bits, meta):
    chosen = [i for i in range(meta["n"]) if int(bits[i]) == 1]
    weight = sum(meta["weights"][i] for i in chosen)
    profit = sum(meta["profits"][i] for i in chosen)
    slack_value = 0
    for j in range(meta["slack"]):
        slack_value += int(bits[meta["n"] + j]) * (2**j)
    feasible = (weight + slack_value) == meta["budget"] or weight <= meta["budget"]
    # 松弛变量应当恰好补到预算；若采样没对齐，仍以权重是否超预算判断可行性
    feasible = weight <= meta["budget"]
    return chosen, profit, weight, feasible


def dp_knapsack(profits, weights, budget: int):
    weights = [int(math.ceil(float(w))) for w in weights]
    profits = [float(p) for p in profits]
    cap = int(budget)
    n = len(profits)
    neg = -1.0e300
    dp = [[neg] * (cap + 1) for _ in range(n + 1)]
    parent = [[-1] * (cap + 1) for _ in range(n + 1)]
    dp[0][0] = 0.0
    for i in range(1, n + 1):
        w = weights[i - 1]
        p = profits[i - 1]
        for c in range(cap + 1):
            dp[i][c] = dp[i - 1][c]
            parent[i][c] = c
        if w > cap:
            continue
        for c in range(w, cap + 1):
            cand = dp[i - 1][c - w] + p
            if cand > dp[i][c]:
                dp[i][c] = cand
                parent[i][c] = c - w
    best_c = max(range(cap + 1), key=lambda c: dp[n][c])
    chosen = []
    c = best_c
    for i in range(n, 0, -1):
        prev = parent[i][c]
        if prev != c:
            chosen.append(i - 1)
            c = prev
    chosen.reverse()
    profit = float(sum(profits[i] for i in chosen))
    weight = int(sum(weights[i] for i in chosen))
    return chosen, profit, weight


def repair_selection(chosen, meta):
    """超预算时按单位利润从低到高丢弃，直到重量不超过预算。"""
    chosen = list(chosen)
    def weight_of(items):
        return sum(meta["weights"][i] for i in items)

    while chosen and weight_of(chosen) > meta["budget"]:
        chosen.sort(key=lambda i: meta["profits"][i] / max(meta["weights"][i], 1))
        chosen.pop(0)
    profit = float(sum(meta["profits"][i] for i in chosen))
    weight = int(weight_of(chosen))
    return chosen, profit, weight


def solve_qaia(profits, weights, budget, *, algorithm="simcim", num_reads=100, n_iter=120, seed=0):
    bqm, meta = build_qubo(profits, weights, budget)
    sampleset = sample_ising(bqm, algorithm=algorithm, num_reads=num_reads, n_iter=n_iter, seed=seed)
    # 先保留可行采样里利润最高者；若没有可行采样，再取利润最高的不可行采样并做修复
    best = None
    for rec, energy in zip(sampleset.record.sample, sampleset.record.energy):
        chosen, profit, weight, feasible = decode_selection(rec, meta)
        item = (feasible, profit, -weight, chosen, float(energy))
        if best is None or item[:3] > best[:3]:
            best = item
    feasible, profit, neg_w, chosen, energy = best
    repaired, repaired_profit, repaired_weight = repair_selection(chosen, meta)
    return {
        "chosen": repaired,
        "profit": repaired_profit,
        "weight": repaired_weight,
        "feasible": repaired_weight <= meta["budget"],
        "raw_feasible": bool(feasible),
        "raw_profit": float(profit),
        "raw_weight": int(-neg_w),
        "energy": energy,
        "n_vars": meta["n"] + meta["slack"],
    }


def solve_interaction_qaia(
    profits, interactions, weights, budget, *, algorithm="simcim", num_reads=100, n_iter=120, seed=0
):
    """按捕获利润（含交互）挑选样本，超预算仍用单位利润修复。"""
    bqm, meta = build_interaction_qubo(profits, interactions, weights, budget)
    sampleset = sample_ising(bqm, algorithm=algorithm, num_reads=num_reads, n_iter=n_iter, seed=seed)
    best = None
    for rec, energy in zip(sampleset.record.sample, sampleset.record.energy):
        chosen, _profit, weight, feasible = decode_selection(rec, meta)
        savings = captured_savings(chosen, meta)
        item = (feasible, savings, -weight, chosen, float(energy))
        if best is None or item[:3] > best[:3]:
            best = item
    feasible, _savings, neg_w, chosen, energy = best
    repaired, linear_profit, repaired_weight = repair_selection(chosen, meta)
    return {
        "chosen": repaired,
        "profit": captured_savings(repaired, meta),
        "linear_profit": linear_profit,
        "weight": repaired_weight,
        "feasible": repaired_weight <= meta["budget"],
        "raw_feasible": bool(feasible),
        "raw_profit": captured_savings(chosen, meta),
        "raw_weight": int(-neg_w),
        "energy": energy,
        "n_vars": meta["n"] + meta["slack"],
    }
