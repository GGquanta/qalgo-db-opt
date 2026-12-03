"""稠密 QAIA：不对 QUBO 做拓扑约简。"""

from __future__ import annotations

import time

import numpy as np

from qaiadb.samplers.qaia import sample_ising
from qaiadb.solvers.qubo_join import JoinQubo, decode_order, sample_to_array


def solve_dense(card, sel, *, algorithm="simcim", num_reads=64, n_iter=100, seed=0, select="energy"):
    """select=energy 只解码能量最低的样本。select=batch_cost 在同一次样本里按解码代价取最小。"""
    if select not in ("energy", "batch_cost"):
        raise ValueError(f"未知选择方式 {select}")
    started = time.perf_counter()
    pred, pred_sel = _pred(sel)
    model = JoinQubo(card, pred, pred_sel)
    build_s = time.perf_counter() - started
    sample_started = time.perf_counter()
    sampleset = sample_ising(
        model.bqm,
        algorithm=algorithm,
        num_reads=num_reads,
        n_iter=n_iter,
        seed=seed,
    )
    sample_s = time.perf_counter() - sample_started
    order, cost, repaired, energy, examined = _choose(sampleset, model, card, pred, pred_sel, select)
    elapsed = build_s + sample_s if select == "energy" else time.perf_counter() - started
    return {
        "order": order,
        "db_cost": cost,
        "repaired": repaired,
        "qubo_energy": energy,
        "n_vars": model.n_vars,
        "build_ms": build_s * 1000.0,
        "sample_ms": sample_s * 1000.0,
        "solver_ms": elapsed * 1000.0,
        "algorithm": algorithm,
        "select": select,
        "samples_examined": examined,
    }


def _choose(sampleset, model, card, pred, pred_sel, select):
    if select == "energy":
        best = sampleset.first
        bits = sample_to_array(best.sample, model.n_vars)
        order, cost, repaired = decode_order(bits, card, pred, pred_sel)
        return order, cost, repaired, float(best.energy), 1
    variables = list(sampleset.variables)
    chosen = None
    examined = 0
    for record in sampleset.record:
        examined += 1
        sample = {variable: int(bit) for variable, bit in zip(variables, record.sample)}
        bits = sample_to_array(sample, model.n_vars)
        order, cost, repaired = decode_order(bits, card, pred, pred_sel)
        energy = float(record.energy)
        if chosen is None or cost < chosen[1] or (cost == chosen[1] and energy < chosen[3]):
            chosen = (order, cost, repaired, energy)
    if chosen is None:
        raise RuntimeError("批量采样没有样本")
    return (*chosen, examined)


def _pred(sel):
    from qaiadb.solvers.qubo_join import predicates_from_selectivity

    return predicates_from_selectivity(np.asarray(sel, dtype=np.float64))
