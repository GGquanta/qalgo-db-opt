"""SimCIM、bSB、dSB。能量约定与 dimod 一致：E = h·s + Σ_{i<j} J_ij s_i s_j。"""

from __future__ import annotations

import os
from typing import Callable

import numpy as np
from scipy import sparse


def bqm_to_ising_matrix(bqm):
    """返回变量顺序、线性场 h、对称耦合 J（E = 0.5 s^T J s + h·s）。"""
    variables = list(bqm.variables)
    h_dict, J_dict, offset = bqm.to_ising()
    index = {v: i for i, v in enumerate(variables)}
    n = len(variables)
    h = np.zeros(n, dtype=np.float64)
    for v, bias in h_dict.items():
        i = index.get(v)
        if i is not None:
            h[i] = float(bias)
    rows: list[int] = []
    cols: list[int] = []
    data: list[float] = []
    for (u, v), bias in J_dict.items():
        i = index.get(u)
        j = index.get(v)
        if i is None or j is None or i == j:
            continue
        b = float(bias)
        rows.extend((i, j))
        cols.extend((j, i))
        data.extend((b, b))
    if rows:
        J = sparse.csr_matrix((data, (rows, cols)), shape=(n, n), dtype=np.float64)
    else:
        J = sparse.csr_matrix((n, n), dtype=np.float64)
    return variables, h, J, float(offset)


def ising_energies(spins: np.ndarray, h: np.ndarray, J: sparse.csr_matrix) -> np.ndarray:
    """spins 形状 (n, batch)，取值 ±1。"""
    field = h[:, None] + 0.5 * (J @ spins)
    return np.sum(field * spins, axis=0)


def _scale_pair(J: sparse.csr_matrix, h: np.ndarray) -> tuple[sparse.csr_matrix, np.ndarray, float]:
    jmax = float(np.max(np.abs(J.data))) if J.nnz else 0.0
    hmax = float(np.max(np.abs(h))) if h.size else 0.0
    scale = max(jmax, hmax, 1e-9)
    return J / scale, h / scale, scale


def _sign_spins(x: np.ndarray) -> np.ndarray:
    spins = np.sign(x)
    spins[spins == 0] = 1
    return spins


def simcim(
    J: sparse.csr_matrix,
    h: np.ndarray,
    *,
    n_iter: int = 120,
    batch_size: int = 32,
    seed: int = 0,
) -> np.ndarray:
    """相干伊辛机仿真。返回 spins，形状 (n, batch)。"""
    rng = np.random.default_rng(seed)
    Jc, hc, _ = _scale_pair(-J, -h)
    n = h.shape[0]
    x = rng.normal(0.0, 0.1, size=(n, batch_size))
    dx = np.zeros_like(x)
    pumps = (np.tanh(np.linspace(-3.0, 3.0, n_iter)) - 1.0) * 6.5
    noise = 0.03
    for step in range(n_iter):
        field = Jc @ x + hc[:, None]
        new_dc = (-(1.0 + pumps[step]) * x + field) * 0.01
        new_dc += rng.normal(0.0, noise, size=x.shape)
        dx = 0.9 * dx + 0.1 * new_dc
        cand = x + dx
        x = np.where(np.abs(cand) <= 1.0, cand, x)
    return _sign_spins(x)


def _sb_common(
    J: sparse.csr_matrix,
    h: np.ndarray,
    *,
    n_iter: int,
    batch_size: int,
    seed: int,
    discrete: bool,
) -> np.ndarray:
    rng = np.random.default_rng(seed)
    Jc, hc, _ = _scale_pair(-J, -h)
    n = h.shape[0]
    # 耦合强度按度缩放，避免大幅振荡
    degree = np.asarray(np.abs(Jc).sum(axis=1)).ravel()
    c0 = 0.5 / max(float(np.mean(degree)), 1e-6)
    dt = 0.5
    a0 = 1.0
    x = rng.normal(0.0, 0.1, size=(n, batch_size))
    y = np.zeros_like(x)
    for step in range(n_iter):
        a = 0.0 if n_iter <= 1 else step / (n_iter - 1)
        src = _sign_spins(x) if discrete else x
        force = (-(a0 - a) * x) + c0 * (Jc @ src + hc[:, None])
        y = y + force * dt
        x = x + a0 * y * dt
        hit = np.abs(x) > 1.0
        x = np.clip(x, -1.0, 1.0)
        y = np.where(hit, 0.0, y)
    return _sign_spins(x)


def bsb(J, h, *, n_iter=160, batch_size=32, seed=0) -> np.ndarray:
    return _sb_common(J, h, n_iter=n_iter, batch_size=batch_size, seed=seed, discrete=False)


def dsb(J, h, *, n_iter=160, batch_size=32, seed=0) -> np.ndarray:
    return _sb_common(J, h, n_iter=n_iter, batch_size=batch_size, seed=seed, discrete=True)


ALGORITHMS: dict[str, Callable] = {
    "simcim": simcim,
    "bsb": bsb,
    "dsb": dsb,
}


def sample_ising(
    bqm,
    *,
    algorithm: str = "simcim",
    num_reads: int = 100,
    n_iter: int | None = None,
    seed: int = 0,
):
    """对 BQM 采样，返回 dimod.SampleSet（变量顺序与 bqm.variables 一致）。"""
    import dimod

    variables, h, J, offset = bqm_to_ising_matrix(bqm)
    algo = ALGORITHMS[algorithm]
    kwargs = {"batch_size": int(num_reads), "seed": int(seed)}
    if n_iter is not None:
        kwargs["n_iter"] = int(n_iter)
    elif os.environ.get("QDBO_QAIA_STEPS"):
        kwargs["n_iter"] = int(os.environ["QDBO_QAIA_STEPS"])
    spins = algo(J, h, **kwargs)
    energies = ising_energies(spins, h, J) + offset
    binary = ((1 - spins) / 2).T.astype(np.int8)  # (batch, n)
    return dimod.SampleSet.from_samples(
        (binary, variables),
        vartype=dimod.BINARY,
        energy=energies,
        num_occurrences=np.ones(binary.shape[0], dtype=np.int64),
    )
