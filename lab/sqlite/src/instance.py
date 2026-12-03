"""6 表：热键多对多 + 相关过滤。SQLite 可 ANALYZE、主键与连接索引。"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

TABLES = ("t0", "t1", "t2", "t3", "t4", "t5")
# t0 维表；t1/t2 在 k 上多对多；t3–t5 沿 t2.id 的 Zipf 外键链（偏向热键行）。
ROW_COUNTS = (3_000, 40_000, 40_000, 8_000, 2_000, 400)
N_KEYS = 200
HOT_FRAC = 0.50
N_STATUS1 = 800


@dataclass(frozen=True)
class JoinInstance:
    names: tuple[str, ...]
    row_counts: tuple[int, ...]
    n_keys: int
    hot_frac: float
    n_status1: int
    seed: int

    @property
    def n(self) -> int:
        return len(self.names)


def default_instance(seed: int = 42) -> JoinInstance:
    return JoinInstance(TABLES, ROW_COUNTS, N_KEYS, HOT_FRAC, N_STATUS1, seed)


def zipf_ids(parent_n: int, child_n: int, rng: np.random.Generator, alpha: float = 1.35) -> np.ndarray:
    ranks = np.arange(1, parent_n + 1, dtype=np.float64)
    weights = 1.0 / np.power(ranks, alpha)
    weights /= weights.sum()
    return rng.choice(parent_n, size=child_n, p=weights).astype(np.int64)


def zipf_ids_ndv(
    parent_n: int,
    child_n: int,
    ndv: int,
    rng: np.random.Generator,
    alpha: float = 1.35,
) -> np.ndarray:
    """Zipf 外键，不同值个数固定为 ndv（取自父表前 ndv 个 id）。

    先各写一行覆盖全部 ndv，剩余按 Zipf 填充，避免重尾导致实际不同值个数远低于设定。
    """
    use = min(int(ndv), int(parent_n), int(child_n))
    if use < 1:
        raise ValueError("ndv must be >= 1")
    out = np.empty(child_n, dtype=np.int64)
    out[:use] = np.arange(use, dtype=np.int64)
    ranks = np.arange(1, use + 1, dtype=np.float64)
    weights = 1.0 / np.power(ranks, alpha)
    weights /= weights.sum()
    if child_n > use:
        out[use:] = rng.choice(use, size=child_n - use, p=weights)
    rng.shuffle(out)
    return out


def uniform_ids_ndv(
    parent_n: int,
    child_n: int,
    ndv: int,
    rng: np.random.Generator,
) -> np.ndarray:
    """均匀外键，不同值个数固定为 ndv。"""
    use = min(int(ndv), int(parent_n))
    if use < 1:
        raise ValueError("ndv must be >= 1")
    return rng.integers(0, use, size=child_n, dtype=np.int64)


def scaled_row_counts(scale: float) -> tuple[int, ...]:
    return tuple(max(30, int(round(count * scale))) for count in ROW_COUNTS)


def generate_histogram_tables(
    scale: float,
    fk_ndv: int,
    *,
    uniform_fk: bool = False,
    seed: int = 42,
    alpha: float = 1.35,
) -> tuple[JoinInstance, dict[str, dict[str, np.ndarray]]]:
    """10 倍量级六表链：外键 NDV 可控；k 与 status 独立，避免低基数热键干扰。"""
    counts = scaled_row_counts(scale)
    n_status1 = max(8, int(round(N_STATUS1 * scale)))
    # k 取较高基数，频率直方图看得见边际，但不制造 k=0 占一半。
    n_keys = max(fk_ndv, 2000)
    inst = JoinInstance(TABLES, counts, n_keys, 0.0, n_status1, seed)
    rng = np.random.default_rng(seed)
    n0, n1, n2, n3, n4, n5 = counts
    t1_k = rng.integers(0, n_keys, size=n1, dtype=np.int64)
    t2_k = rng.integers(0, n_keys, size=n2, dtype=np.int64)
    t1_status = np.zeros(n1, dtype=np.int32)
    chosen = rng.choice(n1, size=min(n_status1, n1), replace=False)
    t1_status[chosen] = 1
    t1_dim = rng.integers(0, n0, size=n1, dtype=np.int64)
    ndv_t5 = min(fk_ndv, n4)
    if uniform_fk:
        t3_fk = uniform_ids_ndv(n2, n3, fk_ndv, rng)
        t4_fk = uniform_ids_ndv(n3, n4, fk_ndv, rng)
        t5_fk = uniform_ids_ndv(n4, n5, ndv_t5, rng)
    else:
        t3_fk = zipf_ids_ndv(n2, n3, fk_ndv, rng, alpha)
        t4_fk = zipf_ids_ndv(n3, n4, fk_ndv, rng, alpha)
        t5_fk = zipf_ids_ndv(n4, n5, ndv_t5, rng, alpha)

    def pad(n: int) -> np.ndarray:
        return rng.integers(0, 10_000, size=n, dtype=np.int32)

    tables = {
        "t0": {"id": np.arange(n0, dtype=np.int64), "pad": pad(n0)},
        "t1": {
            "id": np.arange(n1, dtype=np.int64),
            "dim_id": t1_dim,
            "k": t1_k,
            "status": t1_status,
            "pad": pad(n1),
        },
        "t2": {"id": np.arange(n2, dtype=np.int64), "k": t2_k, "pad": pad(n2)},
        "t3": {"id": np.arange(n3, dtype=np.int64), "fk": t3_fk, "pad": pad(n3)},
        "t4": {"id": np.arange(n4, dtype=np.int64), "fk": t4_fk, "pad": pad(n4)},
        "t5": {"id": np.arange(n5, dtype=np.int64), "fk": t5_fk, "pad": pad(n5)},
    }
    return inst, tables


def generate_tables(inst: JoinInstance) -> dict[str, dict[str, np.ndarray]]:
    rng = np.random.default_rng(inst.seed)
    n0, n1, n2, n3, n4, n5 = inst.row_counts
    n_hot1 = int(round(n1 * inst.hot_frac))
    n_hot2 = int(round(n2 * inst.hot_frac))
    cold_lo = inst.n_keys // 2

    t0_id = np.arange(n0, dtype=np.int64)
    t1_id = np.arange(n1, dtype=np.int64)
    t2_id = np.arange(n2, dtype=np.int64)

    t1_k = np.empty(n1, dtype=np.int64)
    t1_k[:n_hot1] = 0
    t1_k[n_hot1:] = rng.integers(1, inst.n_keys, size=n1 - n_hot1)
    t2_k = np.empty(n2, dtype=np.int64)
    t2_k[:n_hot2] = 0
    t2_k[n_hot2:] = rng.integers(1, inst.n_keys, size=n2 - n_hot2)

    t1_status = np.zeros(n1, dtype=np.int32)
    cold = np.flatnonzero(t1_k >= cold_lo)
    if len(cold) < inst.n_status1:
        raise RuntimeError("cold keys fewer than n_status1")
    chosen = rng.choice(cold, size=inst.n_status1, replace=False)
    t1_status[chosen] = 1

    t1_dim = rng.integers(0, n0, size=n1, dtype=np.int64)
    # 六成 Zipf 偏向热键 id，四成均匀，保证冷键路径上 COUNT 非零。
    n_zipf = int(round(0.6 * n3))
    t3_fk = np.empty(n3, dtype=np.int64)
    t3_fk[:n_zipf] = zipf_ids(n2, n_zipf, rng)
    t3_fk[n_zipf:] = rng.integers(0, n2, size=n3 - n_zipf)
    rng.shuffle(t3_fk)
    t4_fk = zipf_ids(n3, n4, rng)
    t5_fk = zipf_ids(n4, n5, rng)

    def pad(n: int) -> np.ndarray:
        return rng.integers(0, 10_000, size=n, dtype=np.int32)

    return {
        "t0": {"id": t0_id, "pad": pad(n0)},
        "t1": {
            "id": t1_id,
            "dim_id": t1_dim,
            "k": t1_k,
            "status": t1_status,
            "pad": pad(n1),
        },
        "t2": {"id": t2_id, "k": t2_k, "pad": pad(n2)},
        "t3": {"id": np.arange(n3, dtype=np.int64), "fk": t3_fk, "pad": pad(n3)},
        "t4": {"id": np.arange(n4, dtype=np.int64), "fk": t4_fk, "pad": pad(n4)},
        "t5": {"id": np.arange(n5, dtype=np.int64), "fk": t5_fk, "pad": pad(n5)},
    }
