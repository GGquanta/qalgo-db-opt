"""left-deep 连接顺序的代价、QUBO 与解码。

QUBO 按 Liu 等 PVLDB 2026 的 V / PRED / SLACK 分组展开，变量顺序为
关系块、谓词块、各连接步的松弛变量。不依赖 docplex。
"""

from __future__ import annotations

import math

import dimod
import numpy as np


def predicates_from_selectivity(sel: np.ndarray):
    pred = []
    pred_sel = []
    n = sel.shape[0]
    for i in range(n):
        for j in range(i + 1, n):
            if abs(float(sel[i, j]) - 1.0) > 1e-12:
                pred.append((i, j))
                pred_sel.append(float(sel[i, j]))
    return pred, pred_sel


def selectivity_of(order, position, pred, pred_sel) -> float:
    factor = 1.0
    new_rel = order[position]
    index = {edge: k for k, edge in enumerate(pred)}
    for earlier in order[:position]:
        forward = (earlier, new_rel)
        reverse = (new_rel, earlier)
        if forward in index:
            factor *= pred_sel[index[forward]]
        elif reverse in index:
            factor *= pred_sel[index[reverse]]
    return factor


def left_deep_cost(order, card, pred, pred_sel) -> float:
    """C_out：逐步中间结果基数之和。首表基数不计入。"""
    if len(order) <= 1:
        return 0.0
    previous = float(card[order[0]])
    total = 0.0
    for pos in range(1, len(order)):
        previous = previous * float(card[order[pos]]) * selectivity_of(
            order, pos, pred, pred_sel
        )
        total += previous
    return float(total)


def _log10_round(values, decimals: int) -> np.ndarray:
    """对数编码。选择率为 0 的项按 10^(-decimals-4) 兜底，避免 log(0)。

    JOB q15、q16 的选择率矩阵含 0。C_out 仍使用原始 0，这里只影响 QUBO 系数。
    """
    arr = np.asarray(values, dtype=np.float64)
    floor = 10.0 ** (-(decimals + 4))
    return np.round(np.log10(np.maximum(arr, floor)), decimals)


class JoinQubo:
    def __init__(self, card, pred, pred_sel, *, log_thres=0.63, decimals=2, penalty_scaling=2, minimum_penalty=20):
        self.card_raw = [float(x) for x in card]
        self.pred = list(pred)
        self.pred_sel_raw = [float(x) for x in pred_sel]
        self.card = _log10_round(self.card_raw, decimals)
        self.pred_sel = _log10_round(self.pred_sel_raw, decimals) if self.pred_sel_raw else np.zeros(0)
        self.R = len(self.card_raw)
        self.P = len(self.pred)
        self.J = self.R - 2
        if self.J < 1:
            raise ValueError("连接顺序 QUBO 至少需要 3 张表")
        precision = 10.0 ** (-decimals)
        self.S = int(math.floor(math.log2(log_thres / precision))) + 1
        self.slack_coeff = np.asarray([precision * (2**i) for i in range(self.S)], dtype=np.float64)
        penalty = self.J * penalty_scaling
        self.penalty = float(max(minimum_penalty, penalty))
        self.n_vars = self.R * self.J + self.P * self.J + self.S * self.J
        self.bqm = self._build()

    def v_index(self, relation: int, step: int) -> int:
        return relation * self.J + step

    def p_index(self, predicate: int, step: int) -> int:
        return self.R * self.J + predicate * self.J + step

    def s_index(self, step: int, bit: int) -> int:
        return self.R * self.J + self.P * self.J + step * self.S + bit

    def groups(self) -> dict[str, list[int]]:
        variables = list(self.bqm.variables)
        n_v = self.R * self.J
        n_p = self.P * self.J
        return {
            "V": variables[:n_v],
            "PRED": variables[n_v : n_v + n_p],
            "SLACK": variables[n_v + n_p :],
        }

    def _build(self) -> dimod.BinaryQuadraticModel:
        linear = np.zeros(self.n_vars, dtype=np.float64)
        quad: dict[tuple[int, int], float] = {}

        def add_quad(i: int, j: int, value: float) -> None:
            if i == j:
                linear[i] += value
                return
            a, b = (i, j) if i < j else (j, i)
            quad[(a, b)] = quad.get((a, b), 0.0) + value

        def add_square(coeffs: dict[int, float], constant: float, weight: float = 1.0) -> None:
            items = list(coeffs.items())
            for i, ai in items:
                # (c + a_i x_i)^2 的线性与对角：a_i^2 x_i + 2 c a_i x_i
                add_quad(i, i, weight * (ai * ai + 2.0 * constant * ai))
            for p in range(len(items)):
                i, ai = items[p]
                for q in range(p + 1, len(items)):
                    j, aj = items[q]
                    add_quad(i, j, weight * (2.0 * ai * aj))

        for step in range(self.J):
            required = step + 2
            coeffs = {self.v_index(t, step): 1.0 for t in range(self.R)}
            add_square(coeffs, constant=-float(required), weight=self.penalty)

        for rel in range(self.R):
            for step in range(1, self.J):
                prev = self.v_index(rel, step - 1)
                cur = self.v_index(rel, step)
                add_quad(prev, prev, self.penalty)
                add_quad(prev, cur, -self.penalty)

        for p, (a, b) in enumerate(self.pred):
            for step in range(self.J):
                pv = self.p_index(p, step)
                add_quad(pv, pv, 2.0 * self.penalty)
                add_quad(pv, self.v_index(a, step), -self.penalty)
                add_quad(pv, self.v_index(b, step), -self.penalty)

        for step in range(self.J):
            coeffs = {}
            for bit in range(self.S):
                coeffs[self.s_index(step, bit)] = float(self.slack_coeff[bit])
            for rel in range(self.R):
                coeffs[self.v_index(rel, step)] = coeffs.get(self.v_index(rel, step), 0.0) - float(
                    self.card[rel]
                )
            for p in range(self.P):
                coeffs[self.p_index(p, step)] = -float(self.pred_sel[p])
            add_square(coeffs, constant=0.0, weight=1.0)

        bqm = dimod.BinaryQuadraticModel(linear, quad, 0.0, dimod.BINARY)
        return bqm


def decode_order(sample, card, pred, pred_sel):
    """按连接步上的位权恢复顺序，并在原序与连通修复之间取 C_out 更小者。"""
    card = list(card)
    n = len(card)
    joins = n - 2
    bits = np.asarray(sample[: n * joins], dtype=np.float64)
    weights = np.arange(joins, 0, -1, dtype=np.float64)
    presence = bits.reshape(n, joins) @ weights
    raw = np.argsort(-presence, kind="stable").astype(int).tolist()
    raw_cost = left_deep_cost(raw, card, pred, pred_sel)
    connected = _connect(raw, presence, pred)
    connected_cost = left_deep_cost(connected, card, pred, pred_sel)
    if connected_cost < raw_cost:
        return connected, connected_cost, True
    return raw, raw_cost, False


def _connect(raw_order, presence, pred):
    if not pred:
        return list(raw_order)
    neighbors: dict[int, set[int]] = {}
    for a, b in pred:
        neighbors.setdefault(a, set()).add(b)
        neighbors.setdefault(b, set()).add(a)
    order = [int(raw_order[0])]
    seen = set(order)
    while len(order) < len(raw_order):
        frontier = []
        for rel in order:
            for nxt in neighbors.get(rel, ()):
                if nxt not in seen:
                    frontier.append(nxt)
        if frontier:
            nxt = max(set(frontier), key=lambda r: float(presence[r]))
        else:
            rest = [r for r in raw_order if r not in seen]
            nxt = max(rest, key=lambda r: float(presence[r]))
        order.append(int(nxt))
        seen.add(int(nxt))
    return order


def sample_to_array(sample, n_vars: int) -> np.ndarray:
    if isinstance(sample, dict):
        keys = list(sample)
        if keys and keys[0] == 0 or (keys and isinstance(keys[0], (int, np.integer))):
            return np.asarray([int(sample[i]) for i in range(n_vars)], dtype=np.int8)
        raise TypeError("字典采样缺少整数变量名")
    arr = np.asarray(sample, dtype=np.int8).ravel()
    if arr.size < n_vars:
        raise ValueError("采样长度短于变量数")
    return arr[:n_vars]
