"""Automatic training round (used by .github/workflows/nightly-train.yml, also runnable by hand).

1. Train an SB3 DQN against a mix of opponents (each match draws one: M6's OpponentSampler, uniform) for a number
   of steps or minutes, keeping its best checkpoint on the validation seeds (train_sb3.py --no-export).
2. Play the candidate and the current best site model on the same unseen test seeds (20001-20100, never used in
   training, DR-05) against every scripted opponent, with one and the same forward pass for both.
3. Promote the candidate to models/ only if its mean win rate is higher; record every round in models/history.json.

    python auto_train.py --steps 300000 --max-minutes 150
    python auto_train.py --steps 20000 --test-seeds 10 --name smoke      # a quick try
"""
from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from export_sb3 import MODELS, export
from strategy_env import StrategyEnv

HERE = Path(__file__).resolve().parent
OPPONENTS = ["random-valid", "rush", "turtle"]
TEST_SEEDS = list(range(20001, 20101))


def wilson(p: float, n: int, z: float = 1.96) -> tuple[float, float]:
    mid, half = p + z * z / (2 * n), z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return max(0.0, (mid - half) / (1 + z * z / n)), min(1.0, (mid + half) / (1 + z * z / n))


class AsglPolicy:
    """The site's model file (asgl-mlp-v1: ReLU MLP, W row-major [out][in]) as a greedy policy over valid actions."""
    def __init__(self, path: Path):
        j = json.loads(path.read_text(encoding="utf-8"))
        self.meta, layers = j.get("meta", {}), j["layers"]
        self.W = [np.asarray(w, dtype=np.float32).reshape(layers[i + 1], layers[i]) for i, w in enumerate(j["W"])]
        self.b = [np.asarray(b, dtype=np.float32) for b in j["b"]]

    def act(self, obs: np.ndarray, mask: np.ndarray) -> int:
        x = obs.astype(np.float32)
        for i, (W, b) in enumerate(zip(self.W, self.b)):
            x = W @ x + b
            if i < len(self.W) - 1:
                x = np.maximum(x, 0)
        x[mask == 0] = -np.inf
        return int(np.argmax(x))


def play(policy: AsglPolicy, opponent: str, seeds: list[int], turn_limit: int = 200) -> float:
    env = StrategyEnv(opponent=opponent, turn_limit=turn_limit, mode="eval")
    score = 0.0
    try:
        for seed in seeds:
            obs, info = env.reset(seed=seed)
            done = False
            while not done:
                obs, _, term, trunc, info = env.step(policy.act(obs, info["action_mask"]))
                done = term or trunc
            score += {"win": 1.0, "draw": 0.5}.get(info["outcome"], 0.0)
    finally:
        env.close()
    return score / len(seeds)


def scorecard(policy: AsglPolicy, seeds: list[int]) -> dict:
    rates = {o: play(policy, o, seeds) for o in OPPONENTS}
    return {"perOpponent": rates, "mean": sum(rates.values()) / len(rates), "matchesPerOpponent": len(seeds)}


def current_best(models: Path) -> Path | None:
    idx = json.loads((models / "index.json").read_text(encoding="utf-8")) if (models / "index.json").exists() else {"models": []}
    if idx.get("best") and (models / idx["best"]).exists():
        return models / idx["best"]
    files = [models / m["file"] for m in idx["models"] if (models / m["file"]).exists()]
    if not files:
        return None
    return max(files, key=lambda f: json.loads(f.read_text(encoding="utf-8")).get("meta", {}).get("testMean", -1))


def summary(lines: list[str]) -> None:
    text = "\n".join(lines) + "\n"
    print(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(text)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--steps", type=int, default=300_000)
    ap.add_argument("--max-minutes", type=float, default=0)
    ap.add_argument("--opponents", default=",".join(OPPONENTS))
    ap.add_argument("--envs", type=int, default=4)
    ap.add_argument("--test-seeds", type=int, default=100, help="test matches per opponent (at most 100)")
    ap.add_argument("--name", default=None)
    ap.add_argument("--models", default=str(MODELS))
    ap.add_argument("--no-collected", action="store_true", help="do not use the games collected on the site")
    a = ap.parse_args()
    models = Path(a.models)
    day = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M")
    name = a.name or f"auto-{day}"
    seeds = TEST_SEEDS[: max(1, min(100, a.test_seeds))]

    cmd = [sys.executable, "train_sb3.py", "--steps", str(a.steps), "--opponent", a.opponents, "--envs", str(a.envs),
           "--name", name, "--no-export", "--eval-matches", "20"]
    if a.max_minutes:
        cmd += ["--max-minutes", str(a.max_minutes)]
    # experience from the games collected on the site (tools/pull-games.mjs -> data/games/) goes into the replay buffer first
    if not a.no_collected:
        trans = HERE / "runs" / "collected-transitions.json"
        (HERE / "runs").mkdir(exist_ok=True)
        try:
            subprocess.run(["node", str(HERE.parent / "tools" / "games-to-transitions.mjs"), str(trans)], check=True)
            cmd += ["--prefill", str(trans)]
        except (OSError, subprocess.CalledProcessError) as e:
            print(f"No collected experience this round ({e}).", flush=True)
    print("Training:", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=HERE, check=True)

    run = HERE / "runs" / name
    if not (run / "best_model.zip").exists():
        summary([f"## Training round {name}", "No checkpoint was kept (no validation ran); nothing to compare."])
        return 0
    tmp = run / "candidate"
    cand_file = export(str(run / "best_model.zip"), f"SB3 {name}", {"opponent": a.opponents}, models=tmp)
    cand = scorecard(AsglPolicy(cand_file), seeds)
    best_file = current_best(models)
    best = scorecard(AsglPolicy(best_file), seeds) if best_file else None

    promoted = best is None or cand["mean"] > best["mean"]
    record = {"at": datetime.now(timezone.utc).isoformat(), "name": name, "steps": a.steps, "opponents": a.opponents,
              "candidate": cand, "best": {"file": best_file.name, **best} if best else None, "promoted": promoted}
    if promoted:
        lo, hi = wilson(cand["mean"], len(seeds) * len(OPPONENTS))
        f = export(str(run / "best_model.zip"), f"SB3 {name}",
                   {"opponent": a.opponents, "opponentId": a.opponents.split(",")[0], "steps": a.steps,
                    "testMean": cand["mean"], "testPerOpponent": cand["perOpponent"], "testN": len(seeds),
                    "testLo": lo, "testHi": hi, "winRate": cand["mean"], "auto": True}, models=models)
        idx = json.loads((models / "index.json").read_text(encoding="utf-8"))
        idx["best"] = f.name
        (models / "index.json").write_text(json.dumps(idx), encoding="utf-8")
        record["file"] = f.name
    hist_file = models / "history.json"
    hist = json.loads(hist_file.read_text(encoding="utf-8")) if hist_file.exists() else {"rounds": []}
    hist["rounds"].append(record)
    hist_file.write_text(json.dumps(hist, indent=1), encoding="utf-8")

    pct = lambda x: f"{x:.0%}"
    rows = [f"| {o} | {pct(cand['perOpponent'][o])} | {pct(best['perOpponent'][o]) if best else '-'} |" for o in OPPONENTS]
    summary([f"## Training round {name}", f"{a.steps:,} steps against {a.opponents}; {len(seeds)} unseen test matches per opponent.",
             "", "| opponent | new model | current best |", "|---|---|---|", *rows,
             f"| **mean** | **{pct(cand['mean'])}** | **{pct(best['mean']) if best else '-'}** |", "",
             f"**{'Promoted to models/ (' + record['file'] + ')' if promoted else 'Kept the current best: the new model did not win more.'}**"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
