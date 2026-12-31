"""Export the Q-network of a Stable-Baselines3 DQN to the site's model format (asgl-mlp-v1), so the site can play it.

    python export_sb3.py runs/rv-500k/best_model.zip --name "SB3 DQN vs Random-Valid"
The file goes to ../models/sb3-<slug>.json and is added to ../models/index.json.
"""
from __future__ import annotations

import argparse
import json
import re
from datetime import datetime, timezone
from pathlib import Path

import torch
from stable_baselines3 import DQN

MODELS = Path(__file__).resolve().parent.parent / "models"


def to_asgl(model: DQN) -> dict:
    linears = [m for m in model.q_net.q_net if isinstance(m, torch.nn.Linear)]
    acts = [m for m in model.q_net.q_net if not isinstance(m, torch.nn.Linear)]
    if not all(isinstance(a, torch.nn.ReLU) for a in acts):
        raise ValueError("the site's MLP supports ReLU only")
    layers = [linears[0].in_features] + [l.out_features for l in linears]
    if layers[0] != 41 or layers[-1] != 10:
        raise ValueError(f"expected 41 inputs and 10 outputs, got {layers}")
    W = [[float(f"{v:.6g}") for v in l.weight.detach().cpu().numpy().reshape(-1)] for l in linears]   # row-major W[j*in+i]
    b = [[float(f"{v:.6g}") for v in l.bias.detach().cpu().numpy()] for l in linears]
    return {"format": "asgl-mlp-v1", "layers": layers, "activation": "relu", "W": W, "b": b}


def load_asgl(model: DQN, j: dict) -> None:
    """The reverse of to_asgl: put a site model's weights into a DQN with the same layers (and its target network)."""
    linears = [m for m in model.q_net.q_net if isinstance(m, torch.nn.Linear)]
    layers = [linears[0].in_features] + [l.out_features for l in linears]
    if j.get("layers") != layers:
        raise ValueError(f"model layers {j.get('layers')} do not match the network {layers}")
    with torch.no_grad():
        for l, W, b in zip(linears, j["W"], j["b"]):
            l.weight.copy_(torch.tensor(W, dtype=torch.float32).reshape(l.out_features, l.in_features))
            l.bias.copy_(torch.tensor(b, dtype=torch.float32))
    model.q_net_target.load_state_dict(model.q_net.state_dict())


def export(zip_path: str, name: str, meta: dict | None = None, models: Path = MODELS) -> Path:
    model = DQN.load(zip_path, device="cpu")
    j = to_asgl(model)
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:50]
    file = f"{slug}.json" if slug.startswith("sb3-") else f"sb3-{slug}.json"
    j["meta"] = {"name": name, "source": "Stable-Baselines3 DQN (python/train_sb3.py)",
                 "savedAt": datetime.now(timezone.utc).isoformat(), **(meta or {})}
    models.mkdir(exist_ok=True)
    (models / file).write_text(json.dumps(j), encoding="utf-8")
    idx_file = models / "index.json"
    idx = json.loads(idx_file.read_text(encoding="utf-8")) if idx_file.exists() else {"models": []}
    idx["models"] = sorted([m for m in idx["models"] if m["file"] != file] +
                           [{"file": file, "name": name, "steps": j["meta"].get("steps"),
                             "opponent": j["meta"].get("opponent"), "winRate": j["meta"].get("winRate")}],
                           key=lambda m: m["file"])
    idx_file.write_text(json.dumps(idx), encoding="utf-8")
    return models / file


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("zip")
    ap.add_argument("--name", required=True)
    a = ap.parse_args()
    print(export(a.zip, a.name))
