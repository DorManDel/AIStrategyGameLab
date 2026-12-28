"""Stable-Baselines3 DQN on the site's game. Can run for hours in a terminal window; Ctrl+C stops and saves.

    python train_sb3.py                                   # 1,000,000 steps vs Random-Valid, 8 envs in parallel
    python train_sb3.py --steps 3000000 --opponent rush --envs 16 --name rush-3m
    python train_sb3.py --steps 20000 --envs 2 --name smoke     # a quick try

Settings follow the project's DQN plan (SRS 4.5.6, SDD A8): MLP 128-128, gamma 0.99, replay buffer, target network,
epsilon-greedy; invalid actions are executed as WAIT with a penalty (FR-RL-05). Every --eval-every steps the greedy
policy plays validation seeds (10001-10040, never used for training, DR-05); the best model is kept in
runs/<name>/best_model.zip and exported to ../models/ for the site.
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from stable_baselines3 import DQN
from stable_baselines3.common.callbacks import BaseCallback
from stable_baselines3.common.vec_env import SubprocVecEnv, DummyVecEnv

from strategy_env import StrategyEnv
from export_sb3 import export

VALIDATION_SEEDS = list(range(10001, 10041))
RESERVED = set(VALIDATION_SEEDS) | set(range(20001, 20101))


class TrainingSeeds(StrategyEnv):
    """Draws training seeds that are never validation or test seeds (DR-05)."""
    def reset(self, *, seed=None, options=None):
        if seed is None:
            while True:
                s = int(self.np_random.integers(1, 1_000_000))
                if s not in RESERVED:
                    seed = s
                    break
        return super().reset(seed=seed, options=options)


def evaluate(model, opponent: str, turn_limit: int, n: int = 20) -> float:
    env = StrategyEnv(opponent=opponent, turn_limit=turn_limit, mode="eval")
    score = 0.0
    try:
        for k in range(n):
            obs, info = env.reset(seed=VALIDATION_SEEDS[k % len(VALIDATION_SEEDS)])
            done = False
            while not done:
                q = model.q_net(model.q_net.obs_to_tensor(obs)[0]).detach().cpu().numpy()[0]
                q[info["action_mask"] == 0] = -np.inf                       # masked greedy choice (FR-AI-02)
                obs, _, term, trunc, info = env.step(int(np.argmax(q)))
                done = term or trunc
            score += 1.0 if info["outcome"] == "win" else 0.5 if info["outcome"] == "draw" else 0.0
    finally:
        env.close()
    return score / n


class EvalAndKeepBest(BaseCallback):
    def __init__(self, every, out: Path, opponent, turn_limit, name):
        super().__init__()
        self.every, self.out, self.opponent, self.turn_limit, self.name = every, out, opponent, turn_limit, name
        self.best, self.next = -1.0, every

    def _on_step(self) -> bool:
        if self.num_timesteps >= self.next:
            self.next += self.every
            wr = evaluate(self.model, self.opponent, self.turn_limit)
            print(f"[eval] step {self.num_timesteps:,}: validation win rate {wr:.0%} (best {max(wr, self.best):.0%})", flush=True)
            if wr >= self.best:
                self.best = wr
                self.model.save(self.out / "best_model.zip")
                export(str(self.out / "best_model.zip"), f"SB3 {self.name}",
                       {"steps": self.num_timesteps, "opponent": self.opponent, "opponentId": self.opponent,
                        "winRate": wr, "turnLimit": self.turn_limit})
        return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--steps", type=int, default=1_000_000)
    ap.add_argument("--opponent", default="random-valid")
    ap.add_argument("--envs", type=int, default=8)
    ap.add_argument("--turns", type=int, default=200)
    ap.add_argument("--eval-every", type=int, default=50_000)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--name", default=None)
    a = ap.parse_args()
    name = a.name or f"{a.opponent}-{a.steps // 1000}k"
    out = Path(__file__).resolve().parent / "runs" / name
    out.mkdir(parents=True, exist_ok=True)

    def make(i):
        return lambda: TrainingSeeds(opponent=a.opponent, turn_limit=a.turns)
    Vec = SubprocVecEnv if a.envs > 1 else DummyVecEnv
    venv = Vec([make(i) for i in range(a.envs)])
    venv.seed(a.seed)
    model = DQN("MlpPolicy", venv, learning_rate=1e-4, buffer_size=100_000, learning_starts=1_000, batch_size=64,
                gamma=0.99, train_freq=4, target_update_interval=1_000, exploration_fraction=0.2,
                exploration_final_eps=0.05, policy_kwargs={"net_arch": [128, 128]}, seed=a.seed, verbose=0, device="cpu")
    cb = EvalAndKeepBest(min(a.eval_every, a.steps), out, a.opponent, a.turns, name)
    print(f"SB3 DQN: {a.steps:,} steps vs {a.opponent}, {a.envs} env(s). Ctrl+C stops and keeps the best model.", flush=True)
    try:
        model.learn(total_timesteps=a.steps, callback=cb, progress_bar=False)
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        model.save(out / "last_model.zip")
        venv.close()
    print(f"Best validation win rate {cb.best:.0%}. Files in {out}; the site model is in ../models/.")


if __name__ == "__main__":
    main()
