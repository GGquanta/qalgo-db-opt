"""把本地采样器接到 VLDB26-QDBO 的迭代求解循环。"""

from __future__ import annotations

import importlib
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
QDBO_REPO = ROOT / "third_party" / "VLDB26-QDBO"
PATCH = ROOT / "patches" / "0001-sampler-factory.patch"


def ensure_layout() -> None:
    if not QDBO_REPO.is_dir():
        raise FileNotFoundError(f"缺少 {QDBO_REPO}，请先克隆 VLDB26-QDBO")
    solver = QDBO_REPO / "qdbo" / "iterative_solver.py"
    text = solver.read_text(encoding="utf-8")
    if "QDBO_SAMPLER_FACTORY" not in text:
        anchor = "from dwave.system import DWaveSampler\n"
        replacement = (
            "def open_sampler():\n"
            "    factory = os.environ.get(\"QDBO_SAMPLER_FACTORY\", \"\").strip()\n"
            "    if factory:\n"
            "        import importlib\n"
            "        mod_name, attr = factory.split(\":\")\n"
            "        module = importlib.import_module(mod_name)\n"
            "        return getattr(module, attr)()\n"
            "    from dwave.system import DWaveSampler\n"
            "    return DWaveSampler()\n"
        )
        if anchor not in text:
            raise RuntimeError("iterative_solver.py 中找不到 DWaveSampler 导入，无法打补丁")
        text = text.replace(anchor, replacement, 1)
        text = text.replace(
            "with DWaveSampler() as sampler:",
            "with open_sampler() as sampler:",
            1,
        )
        solver.write_text(text, encoding="utf-8")
    lib = QDBO_REPO / "qdbo" / "embedding" / "cpp_embed_lib.so"
    if not lib.is_file():
        import subprocess

        subprocess.check_call(
            ["bash", str(QDBO_REPO / "qdbo" / "embedding" / "build_cpp_embed.sh")]
        )
    so = str(QDBO_REPO)
    root = str(ROOT)
    if so not in sys.path:
        sys.path.insert(0, so)
    if root not in sys.path:
        sys.path.insert(0, root)
    os.environ["QDBO_SAMPLER_FACTORY"] = "qaiadb.samplers.mock:open_sampler"
    # 避免 import 时再次执行旧字节码
    for name in list(sys.modules):
        if name == "qdbo" or name.startswith("qdbo."):
            if "QDBO_SAMPLER_FACTORY" not in Path(solver).read_text(encoding="utf-8"):
                del sys.modules[name]


def refresh_patch_file() -> None:
    import subprocess

    PATCH.parent.mkdir(parents=True, exist_ok=True)
    diff = subprocess.run(
        ["git", "-C", str(QDBO_REPO), "diff", "--", "qdbo/iterative_solver.py"],
        check=False,
        capture_output=True,
        text=True,
    )
    if diff.stdout.strip():
        PATCH.write_text(diff.stdout, encoding="utf-8")


def _align_embedded_sample(sample, var_order, n_vars: int):
    """嵌入会丢掉放不进拓扑的变量。按原变量下标把采样填回完整比特串。"""
    import numpy as np

    if sample is None:
        return np.zeros(n_vars, dtype=np.int8)
    values = np.asarray(sample).ravel()
    if not var_order:
        return values
    bits = np.zeros(n_vars, dtype=np.int8)
    for value, name in zip(values, var_order):
        index = int(name)
        if 0 <= index < n_vars:
            bits[index] = int(value)
    return bits


def solve_embedded(query_dir: str, embedding: str, iterations: int, kind: str, seed: int) -> dict:
    """走 QDBO 的嵌入与迭代纠正，QUBO 由本地构建，避免 docplex。"""
    ensure_layout()
    os.environ["QDBO_SAMPLER_KIND"] = kind
    os.environ["QDBO_SEED"] = str(seed)
    os.environ["QDBO_SAMPLER_FACTORY"] = "qaiadb.samplers.mock:open_sampler"
    solver = importlib.import_module("qdbo.iterative_solver")
    output = importlib.import_module("qdbo.output")
    from qaiadb.runner.workload import load_query
    from qaiadb.solvers.qubo_join import JoinQubo, decode_order, predicates_from_selectivity

    query = load_query(Path(query_dir))
    import numpy as np

    sel = np.asarray(query["sel"], dtype=float)
    pred, pred_sel = predicates_from_selectivity(sel)
    model = JoinQubo(query["card"], pred, pred_sel, log_thres=0.63, decimals=2, penalty_scaling=2)
    started = time.perf_counter()
    solved = solver.solve_bqm_with_iterative_qa(
        model.bqm,
        partial_objective=None,
        beta=float(os.environ.get("QDBO_BETA", "1.0")),
        n_iterations=int(iterations),
        step=float(os.environ.get("QDBO_STEP", "0.01")),
        num_reads=int(os.environ.get("QDBO_NUM_READS", "100")),
        custom_embedding=embedding,
        query_id=output.make_query_id(query_dir),
        query_meta={"card": query["card"], "pred_sel": pred_sel},
    )
    elapsed = (time.perf_counter() - started) * 1000.0
    best_sample = solved[3]
    timing = solved[6]
    summary = {}
    if isinstance(timing, list):
        for item in timing:
            if isinstance(item, dict) and item.get("__tag__") == "iterative_qa_solve_summary":
                summary = item
    aligned = _align_embedded_sample(best_sample, summary.get("var_order"), model.n_vars)
    order, db_cost, _repaired = decode_order(aligned, query["card"], pred, pred_sel)
    return {
        "order": [int(x) for x in order],
        "db_cost": float(db_cost),
        "solver_ms": elapsed,
        "qdbo_total_ms": summary.get("total_ms"),
        "embedding_stats": summary.get("embedding_stats"),
        "iterations_executed": summary.get("n_iterations_executed"),
    }
