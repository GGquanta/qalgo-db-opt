"""QAIA SimCIM：CUDA / Apple GPU（MPS）/ MindQuantum / numpy。

伊辛输入为 Neal 约定：min h·σ + (1/2) σᵀ J σ。相干伊辛机常用
H = −½σᵀJσ − h·σ，内部对 (J,h) 取反后再演化。
"""

from __future__ import annotations

from typing import Any

import numpy as np

from src.encode import ising_energy


def detect_backend(prefer: str = "auto") -> dict[str, Any]:
    prefer = (prefer or "auto").lower()
    info: dict[str, Any] = {
        "prefer": prefer,
        "cuda": False,
        "mps": False,
        "mindquantum": False,
        "torch": False,
        "device": "cpu",
        "backend": "numpy",
    }
    if prefer == "numpy":
        return info
    try:
        import torch

        info["torch"] = True
        info["cuda"] = bool(torch.cuda.is_available())
        info["mps"] = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
        if prefer in {"auto", "gpu"} and info["cuda"]:
            info["device"] = "cuda"
            info["backend"] = "simcim_cuda"
            return info
        if prefer in {"auto", "gpu"} and info["mps"]:
            info["device"] = "mps"
            info["backend"] = "simcim_mps"
            return info
        if prefer == "gpu":
            return info
    except Exception:
        pass
    if prefer in {"auto", "cpu", "mindquantum"}:
        try:
            from mindquantum.algorithm.qaia import SimCIM  # noqa: F401

            info["mindquantum"] = True
            info["backend"] = "simcim_mq_cpu"
            info["device"] = "cpu"
            return info
        except Exception:
            pass
    return info


def _scale(J: np.ndarray, hi: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    scale = float(max(np.max(np.abs(J)), np.max(np.abs(hi)), 1e-9))
    return J / scale, hi / scale


def _init_amplitudes(
    n: int,
    batch_size: int,
    seed: int,
    spins0: np.ndarray | None,
    device: str | None = None,
):
    if device is None:
        rng = np.random.default_rng(seed)
        if spins0 is None:
            return rng.normal(0.0, 0.1, size=(n, batch_size))
        base = np.asarray(spins0, dtype=float)[:, None] * 0.55
        x = base + rng.normal(0.0, 0.18, size=(n, batch_size))
        return np.clip(x, -0.95, 0.95)
    import torch

    torch.manual_seed(int(seed))
    dev = torch.device(device)
    if spins0 is None:
        return torch.randn(n, batch_size, device=dev, dtype=torch.float32) * 0.1
    base = torch.as_tensor(np.asarray(spins0, dtype=float) * 0.55, device=dev, dtype=torch.float32)
    x = base[:, None] + torch.randn(n, batch_size, device=dev, dtype=torch.float32) * 0.18
    return torch.clamp(x, -0.95, 0.95)


def _numpy_cim(
    J: np.ndarray,
    hi: np.ndarray,
    n_iter: int,
    batch_size: int,
    seed: int,
    spins0: np.ndarray | None,
) -> tuple[np.ndarray, str, np.ndarray]:
    j_n, h_n = J, hi
    j_c, h_c = _scale(-J, -hi)
    n = j_c.shape[0]
    rng = np.random.default_rng(seed)
    x = _init_amplitudes(n, batch_size, seed, spins0)
    dx = np.zeros_like(x)
    pumps = (np.tanh(np.linspace(-3.0, 3.0, n_iter)) - 1.0) * 6.5
    noise = 0.015 if spins0 is not None else 0.03
    for step in range(n_iter):
        pump = pumps[step]
        new_dc = (-(1.0 + pump) * x + (j_c @ x + h_c[:, None])) * 0.01
        new_dc += rng.normal(0.0, noise, size=x.shape)
        dx = 0.9 * dx + 0.1 * new_dc
        cand = x + dx
        x = np.where(np.abs(cand) <= 1.0, cand, x)
    spins = np.sign(x)
    spins[spins == 0] = 1
    return spins, "numpy_cim", x


def _torch_cim(
    J: np.ndarray,
    hi: np.ndarray,
    n_iter: int,
    batch_size: int,
    seed: int,
    spins0: np.ndarray | None,
    device: str,
) -> tuple[np.ndarray, str, np.ndarray]:
    import torch

    j_n, h_n = J, hi
    j_c, h_c = _scale(-J, -hi)
    n = j_c.shape[0]
    dev = torch.device(device)
    jt = torch.as_tensor(j_c, dtype=torch.float32, device=dev)
    ht = torch.as_tensor(h_c, dtype=torch.float32, device=dev)
    x = _init_amplitudes(n, batch_size, seed, spins0, device=device)
    dx = torch.zeros_like(x)
    pumps = (torch.tanh(torch.linspace(-3.0, 3.0, n_iter, device=dev)) - 1.0) * 6.5
    noise = 0.015 if spins0 is not None else 0.03
    for step in range(n_iter):
        pump = pumps[step]
        field = jt @ x + ht[:, None]
        new_dc = (-(1.0 + pump) * x + field) * 0.01
        new_dc = new_dc + torch.randn_like(x) * noise
        dx = 0.9 * dx + 0.1 * new_dc
        cand = x + dx
        x = torch.where(cand.abs() <= 1.0, cand, x)
    spins_t = torch.sign(x)
    spins_t[spins_t == 0] = 1
    spins = spins_t.detach().cpu().numpy()
    amp = x.detach().cpu().numpy()
    tag = "simcim_cuda" if device.startswith("cuda") else "simcim_mps"
    return spins, tag, amp


def _mindquantum_cim(
    J: np.ndarray,
    hi: np.ndarray,
    n_iter: int,
    batch_size: int,
    backend: str,
) -> tuple[np.ndarray, str, np.ndarray]:
    from mindquantum.algorithm.qaia import SimCIM

    js, hs = _scale(-J, -hi)
    sol = SimCIM(js, h=hs, batch_size=batch_size, n_iter=n_iter, backend=backend)
    sol.update()
    amp = np.asarray(sol.x)
    if amp.ndim == 1:
        amp = amp.reshape(-1, 1)
    spins = np.sign(amp)
    spins[spins == 0] = 1
    return spins, f"simcim_{backend}", amp


def run_simcim(
    J: np.ndarray,
    hi: np.ndarray,
    *,
    n_iter: int = 400,
    batch_size: int = 8,
    seed: int = 42,
    spins0: np.ndarray | None = None,
    prefer: str = "auto",
) -> tuple[np.ndarray, str, dict[str, Any]]:
    info = detect_backend(prefer)
    backend = info["backend"]
    if backend in {"simcim_cuda", "simcim_mps"}:
        try:
            spins, tag, amp = _torch_cim(
                J, hi, n_iter, batch_size, seed, spins0, device=info["device"],
            )
            return _attach_batch(spins, tag, amp, J, hi, info)
        except Exception:
            pass
    if backend == "simcim_mq_cpu" or info.get("mindquantum"):
        try:
            spins, tag, amp = _mindquantum_cim(J, hi, n_iter, batch_size, "cpu-float32")
            info["backend"] = tag
            return _attach_batch(spins, tag, amp, J, hi, info)
        except Exception:
            pass
    spins, tag, amp = _numpy_cim(J, hi, n_iter, batch_size, seed, spins0)
    info["backend"] = tag
    return _attach_batch(spins, tag, amp, J, hi, info)


def _attach_batch(spins, tag, amp, J, hi, info):
    batch = np.asarray(spins)
    if batch.ndim == 1:
        batch = np.sign(np.asarray(amp))
    batch = np.sign(batch)
    batch[batch == 0] = 1
    if batch.ndim == 1:
        batch = batch.reshape(-1, 1)
    info["amplitudes"] = amp
    info["batch_spins"] = batch
    energies = np.array([ising_energy(batch[:, b], J, hi) for b in range(batch.shape[1])])
    best = int(np.argmin(energies))
    return batch[:, best].astype(int), tag, info
