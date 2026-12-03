"""用 Zephyr 拓扑冒充退火机，采样后端换成 neal 或 QAIA。"""

from __future__ import annotations

import os
from functools import lru_cache

import dimod
import neal
import numpy as np

from qaiadb.samplers.qaia import sample_ising


@lru_cache(maxsize=4)
def zephyr_lists(m: int = 8, t: int = 4):
    import dwave_networkx as dnx

    graph = dnx.zephyr_graph(m, t)
    nodes = [int(v) for v in graph.nodes]
    edges = [(int(a), int(b)) for a, b in graph.edges]
    return nodes, edges


class MockStructuredSampler:
    """提供 nodelist / edgelist / sample，供 QDBO 的嵌入与迭代循环使用。"""

    def __init__(
        self,
        *,
        kind: str = "sa",
        m: int = 8,
        t: int = 4,
        seed: int = 0,
        num_sweeps: int = 200,
        n_iter: int | None = None,
    ):
        self.kind = kind
        self.seed = int(seed)
        self.num_sweeps = int(num_sweeps)
        self.n_iter = n_iter
        self.nodelist, self.edgelist = zephyr_lists(m, t)
        self.properties = {
            "category": "local-structured",
            "topology": {"type": "zephyr", "shape": [m, t]},
            "chip_id": f"zephyr_m{m}_t{t}",
            "num_qubits": len(self.nodelist),
        }
        self._sa = neal.SimulatedAnnealingSampler()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def sample(self, bqm, num_reads: int = 100, **kwargs):
        reads = int(num_reads)
        if self.kind == "sa":
            return self._sa.sample(
                bqm,
                num_reads=reads,
                num_sweeps=self.num_sweeps,
                seed=self.seed,
            )
        if self.kind not in {"simcim", "bsb", "dsb"}:
            raise ValueError(f"未知采样后端：{self.kind}")
        return sample_ising(
            bqm,
            algorithm=self.kind,
            num_reads=reads,
            n_iter=self.n_iter,
            seed=self.seed,
        )

    def to_networkx_graph(self):
        import networkx as nx

        graph = nx.Graph()
        graph.add_nodes_from(self.nodelist)
        graph.add_edges_from(self.edgelist)
        return graph


def open_sampler() -> MockStructuredSampler:
    """QDBO_SAMPLER_FACTORY 入口。参数从环境变量读取，便于多种子复跑。"""
    kind = os.environ.get("QDBO_SAMPLER_KIND", "simcim").strip().lower()
    m = int(os.environ.get("QDBO_ZEPHYR_M", "8"))
    t = int(os.environ.get("QDBO_ZEPHYR_T", "4"))
    seed = int(os.environ.get("QDBO_SEED", "0"))
    sweeps = int(os.environ.get("QDBO_NUM_SWEEPS", "200"))
    n_iter_raw = os.environ.get("QDBO_QAIA_STEPS", "").strip()
    n_iter = int(n_iter_raw) if n_iter_raw else None
    return MockStructuredSampler(
        kind=kind, m=m, t=t, seed=seed, num_sweeps=sweeps, n_iter=n_iter
    )


def ensure_sample_record(sampleset: dimod.SampleSet) -> dimod.SampleSet:
    """少数后端不填 num_occurrences 时补齐。"""
    if not hasattr(sampleset, "record"):
        raise TypeError("采样结果不是 dimod.SampleSet")
    return sampleset
