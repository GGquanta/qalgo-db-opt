"""动态规划、SimCIM、Neal。"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np

from src.cost import CardEngine, dp_best_order, is_connected_order, plan_cost
from src.decode import decode_order
from src.encode import qubo_energy, qubo_to_ising, spins_to_binary
from src.instance import JoinInstance
from src.simcim import run_simcim


@dataclass
class OrderResult:
    method: str
    order: tuple[int, ...]
    solver_ms: float
    projected: bool
    legal_raw: bool
    cost: float
    extra: dict = field(default_factory=dict)


def solve_dp(engine: CardEngine) -> OrderResult:
    t0 = time.perf_counter()
    order, cost = dp_best_order(engine)
    ms = (time.perf_counter() - t0) * 1000.0
    return OrderResult(
        "dp_exact",
        order,
        ms,
        False,
        True,
        cost,
        {"connected": is_connected_order(order)},
    )


def solve_qaia(
    inst: JoinInstance,
    engine: CardEngine,
    h: np.ndarray,
    Q: np.ndarray,
    *,
    n_iter: int = 1200,
    batch_size: int = 96,
    seed: int = 42,
    prefer: str = "auto",
) -> OrderResult:
    J, hi = qubo_to_ising(h, Q)
    t0 = time.perf_counter()
    best: OrderResult | None = None
    tag = "simcim"
    n_legal = 0
    n_seen = 0
    for offset in range(6):
        spins, tag, info = run_simcim(
            J, hi, n_iter=n_iter, batch_size=batch_size, seed=seed + offset, prefer=prefer,
        )
        batch = info.get("batch_spins")
        if batch is None:
            batch = spins.reshape(-1, 1)
        for b in range(batch.shape[1]):
            x = spins_to_binary(batch[:, b])
            order, projected = decode_order(x, inst.n)
            cand = OrderResult(
                "qaia_simcim",
                order,
                0.0,
                projected,
                not projected,
                plan_cost(order, engine),
                {
                    "backend": tag,
                    "qubo_energy": qubo_energy(x, h, Q),
                    "connected": is_connected_order(order),
                },
            )
            if best is None or _better(cand, best):
                best = cand
            n_seen += 1
            if not projected:
                n_legal += 1
    ms = (time.perf_counter() - t0) * 1000.0
    assert best is not None
    best.solver_ms = ms
    best.extra["device"] = tag
    best.extra["n_seen"] = n_seen
    best.extra["n_legal"] = n_legal
    return best


def _better(cand: OrderResult, best: OrderResult) -> bool:
    c_ok = bool(cand.extra.get("connected", is_connected_order(cand.order)))
    b_ok = bool(best.extra.get("connected", is_connected_order(best.order)))
    if c_ok != b_ok:
        return c_ok
    if cand.legal_raw != best.legal_raw:
        return cand.legal_raw
    return cand.cost < best.cost


def _result_from_spins(
    method: str,
    spins: np.ndarray,
    inst: JoinInstance,
    engine: CardEngine,
    h: np.ndarray,
    Q: np.ndarray,
    backend: str,
) -> OrderResult:
    x = spins_to_binary(spins)
    order, projected = decode_order(x, inst.n)
    return OrderResult(
        method,
        order,
        0.0,
        projected,
        not projected,
        plan_cost(order, engine),
        {
            "backend": backend,
            "qubo_energy": qubo_energy(x, h, Q),
            "connected": is_connected_order(order),
        },
    )


def solve_neal(
    inst: JoinInstance,
    engine: CardEngine,
    h: np.ndarray,
    Q: np.ndarray,
    *,
    num_reads: int = 64,
    seed: int = 42,
) -> OrderResult:
    J, hi = qubo_to_ising(h, Q)
    n = J.shape[0]
    t0 = time.perf_counter()
    try:
        import neal

        sampler = neal.SimulatedAnnealingSampler()
        h_dict = {i: float(hi[i]) for i in range(n)}
        j_dict = {(i, j): float(J[i, j]) for i in range(n) for j in range(i + 1, n) if J[i, j] != 0}
        sampleset = sampler.sample_ising(h_dict, j_dict, num_reads=num_reads, seed=seed)
        tag = "neal"
        best: OrderResult | None = None
        for rec in sampleset.data(fields=["sample"]):
            spins = np.array([int(rec.sample[i]) for i in range(n)], dtype=int)
            cand = _result_from_spins("neal", spins, inst, engine, h, Q, tag)
            if best is None or _better(cand, best):
                best = cand
    except Exception:
        rng = np.random.default_rng(seed)
        best = None
        tag = "numpy_sa"
        for restart in range(16):
            spins = np.where(rng.random(n) > 0.5, 1, -1)
            e = float("inf")
            for t in range(2500):
                i = int(rng.integers(0, n))
                spins[i] *= -1
                s = spins.astype(float)
                e2 = float(hi @ s + 0.5 * s @ J @ s)
                T = 1.0 - t / 2500
                if e2 < e or rng.random() < np.exp(-(e2 - e) / max(T, 1e-6)):
                    e = e2
                else:
                    spins[i] *= -1
                if t % 50 == 0:
                    cand = _result_from_spins("neal", spins, inst, engine, h, Q, tag)
                    if best is None or _better(cand, best):
                        best = cand
            cand = _result_from_spins("neal", spins, inst, engine, h, Q, tag)
            if best is None or _better(cand, best):
                best = cand
    ms = (time.perf_counter() - t0) * 1000.0
    assert best is not None
    best.solver_ms = ms
    return best
