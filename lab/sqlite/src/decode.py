"""比特串 → left-deep 表顺序；非法解用 O(n²) 贪心投影为排列。"""

from __future__ import annotations

import numpy as np


def reshape_assignment(x: np.ndarray, n: int) -> np.ndarray:
    return np.asarray(x, dtype=float).reshape(n, n)


def is_permutation(mat: np.ndarray) -> bool:
    n = mat.shape[0]
    bits = (mat > 0.5).astype(int)
    if bits.sum() != n:
        return False
    if not np.all(bits.sum(axis=0) == 1):
        return False
    if not np.all(bits.sum(axis=1) == 1):
        return False
    return True


def order_from_matrix(mat: np.ndarray) -> tuple[int, ...]:
    n = mat.shape[0]
    bits = (mat > 0.5).astype(int)
    order = [0] * n
    for i in range(n):
        pos = int(np.argmax(bits[i]))
        order[pos] = i
    return tuple(order)


def project_permutation(mat: np.ndarray) -> tuple[int, ...]:
    """贪心分配：反复取剩余表—位置中分数最高的一对。"""
    n = mat.shape[0]
    scores = np.array(mat, dtype=float, copy=True)
    used_t: set[int] = set()
    used_p: set[int] = set()
    order = [-1] * n
    for _ in range(n):
        best = -1e18
        bi, bp = 0, 0
        for i in range(n):
            if i in used_t:
                continue
            for p in range(n):
                if p in used_p:
                    continue
                if scores[i, p] > best:
                    best = float(scores[i, p])
                    bi, bp = i, p
        order[bp] = bi
        used_t.add(bi)
        used_p.add(bp)
    return tuple(order)


def decode_order(x: np.ndarray, n: int) -> tuple[tuple[int, ...], bool]:
    mat = reshape_assignment(x, n)
    if is_permutation(mat):
        return order_from_matrix(mat), False
    return project_permutation(mat), True
