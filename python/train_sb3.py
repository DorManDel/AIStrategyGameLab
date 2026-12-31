"""Stable-Baselines3 DQN on the site's game. Can run for hours in a terminal window; Ctrl+C stops and saves.

    python train_sb3.py --name rv-1m                     # 1,000,000 steps vs Random-Valid
    python train_sb3.py --name rv-1m --resume            # continue after Ctrl+C, a crash or a restart
    python train_sb3.py --name rv-1m-mask --mask         # the same, without wasting steps on invalid actions
    python train_sb3.py --steps 20000 --name smoke       # a quick try

Settings follow the project's DQN plan (SRS 4.5.6, SDD A8): MLP 128-128, gamma 0.99, replay buffer, target network,
epsilon-greedy; invalid actions are executed as WAIT with a penalty (FR-RL-05) unless --mask is given.

Every --eval-every steps the greedy policy plays the validation seeds (10001-10040, never used for training, DR-05).
The best model is kept in runs/<name>/best_model.zip and exported to ../models/ for the site. When the run is
complete, that model plays the 100 test seeds once; quote THAT number, because the best of many validation
results is always a little lucky.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
from stable_baselines3 import DQN
from stable_baselines3.common.callbacks import BaseCallback

from export_sb3 import export, load_asgl, to_asgl
from masked_dqn import MaskedDQN
from node_vec_env import NodeVecEnv
from run_status import RunStatus
from strategy_env import StrategyEnv

VALIDATION_SEEDS = list(range(10001, 10041))
TEST_SEEDS = list(range(20001, 20101))
RESERVED = set(VALIDATION_SEEDS) | set(TEST_SEEDS)
TRAIN_FREQ = 4            # one gradient step per 4 game steps, whatever the number of parallel games


# region games
class TrainingSeeds(StrategyEnv):
    """Draws training seeds that are never validation or test seeds (DR-05)."""
    def reset(self, *, seed=None, options=None):
        if seed is not None:
            self.np_random = np.random.default_rng(seed)
        while True:
            s = int(self.np_random.integers(1, 1_000_000))
            if s not in RESERVED:
                return self.reset_match(s)


def wilson(p: float, n: int, z: float = 1.96) -> tuple[float, float]:
    """95% confidence interval of a win rate p measured on n matches."""
    mid, half = p + z * z / (2 * n), z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return max(0.0, (mid - half) / (1 + z * z / n)), min(1.0, (mid + half) / (1 + z * z / n))


def fixed_opponents(opponent: str) -> str:
    """The pool without 'self': validation needs opponents that do not change during the run."""
    return ",".join(o for o in opponent.split(",") if o.strip() != "self") or "random-valid"


def evaluate(model, opponent: str, turn_limit: int, seeds: list[int]) -> float:
    """Win rate (a draw counts half) of the greedy policy, valid actions only (FR-AI-02)."""
    env = StrategyEnv(opponent=fixed_opponents(opponent), turn_limit=turn_limit, mode="eval")
    score = 0.0
    try:
        for seed in seeds:
            obs, info = env.reset(seed=seed)
            done = False
            while not done:
                q = model.q_net(model.q_net.obs_to_tensor(obs)[0]).detach().cpu().numpy()[0]
                q[info["action_mask"] == 0] = -np.inf
                obs, _, term, trunc, info = env.step(int(np.argmax(q)))
                done = term or trunc
            score += {"win": 1.0, "draw": 0.5}.get(info["outcome"], 0.0)
    finally:
        env.close()
    return score / len(seeds)
# endregion


# region saving and progress
FIXED = ("opponent", "envs", "turns", "seed", "mask")      # a resumed run keeps these from its first start


def save_checkpoint(model, out: Path, best: float, a) -> None:
    """Everything --resume needs. Each file is replaced only once its new version is complete."""
    model.save(out / "last_model.tmp.zip")
    model.save_replay_buffer(out / "replay_buffer.tmp.pkl")
    (out / "last_model.tmp.zip").replace(out / "last_model.zip")
    (out / "replay_buffer.tmp.pkl").replace(out / "replay_buffer.pkl")
    (out / "resume.json").write_text(json.dumps({"best": best, **{k: getattr(a, k) for k in FIXED}}), encoding="utf-8")


class EvalAndKeepBest(BaseCallback):
    """Validates, keeps the best model, saves a checkpoint and reports progress."""
    def __init__(self, a, out: Path, status: RunStatus, best: float):
        super().__init__()
        self.a, self.out, self.status, self.best = a, out, status, best
        self.every = min(a.eval_every, a.steps)

    def _on_training_start(self) -> None:
        self.next = (self.num_timesteps // self.every + 1) * self.every
        self.t0, self.n0, self.beat = time.time(), self.num_timesteps, 0.0
        self.started = time.time()

    def progress(self) -> dict:
        rate = (self.num_timesteps - self.n0) / max(1e-9, time.time() - self.t0)
        left = max(0, self.a.steps - self.num_timesteps)
        return {"step": self.num_timesteps, "stepsPerSecond": round(rate),
                "etaMinutes": round(left / rate / 60) if rate else None, "bestWinRate": max(self.best, 0)}

    def _on_step(self) -> bool:
        if self.a.max_minutes and time.time() - self.started > self.a.max_minutes * 60:
            print(f"Time limit of {self.a.max_minutes:g} min reached at step {self.num_timesteps:,}.", flush=True)
            self.validate()
            return False                                        # stops model.learn; the best model is kept
        if time.time() - self.beat > 30:                      # a sign of life for whoever is watching
            self.beat = time.time()
            self.status.update("training", **self.progress())
        if self.num_timesteps >= self.next:
            self.next += self.every
            self.validate()
        return True

    def validate(self) -> None:
        self.status.update("evaluating", **self.progress())
        n = self.a.eval_matches
        wr = evaluate(self.model, self.a.opponent, self.a.turns, VALIDATION_SEEDS[:n])
        lo, hi = wilson(wr, n)
        if wr > self.best:
            self.best = wr
            self.model.save(self.out / "best_model.zip")
            if not self.a.no_export: export(str(self.out / "best_model.zip"), f"SB3 {self.a.name}",
                   {"steps": self.num_timesteps, "opponent": self.a.opponent, "opponentId": self.a.opponent,
                    "winRate": wr, "valWinRate": wr, "valN": n, "valLo": lo, "valHi": hi,
                    "turnLimit": self.a.turns, "maskTraining": self.a.mask})
        save_checkpoint(self.model, self.out, self.best, self.a)
        if self.a.self_path:                                  # self-play: the 'self' opponent becomes this version
            snap = self.out / "self.json"
            snap.write_text(json.dumps(to_asgl(self.model)), encoding="utf-8")
            self.training_env.env_method("set_self", str(snap))
        p = self.progress()
        self.status.log_eval(step=self.num_timesteps, winRate=wr, lo=lo, hi=hi, matches=n)
        self.status.update("training", winRate=wr, **p)
        print(f"[eval] step {self.num_timesteps:,}: validation win rate {wr:.0%} (95% CI {lo:.0%}-{hi:.0%}, "
              f"best {self.best:.0%}) | {p['stepsPerSecond']} steps/s, about {p['etaMinutes']} min left", flush=True)


def keep_awake() -> None:
    """Windows: no automatic sleep while this process runs. The screen may still turn off."""
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)
# endregion


# region command line
def prefill(model, path: Path) -> int:
    """Adds experience from collected games (same features and reward as the environment) to the replay buffer."""
    if not path.exists():
        return 0
    d = json.loads(path.read_text(encoding="utf-8"))
    rb, n_env = model.replay_buffer, model.replay_buffer.n_envs
    obs, nxt = np.asarray(d["obs"], dtype=np.float32), np.asarray(d["next"], dtype=np.float32)
    act, rew, done = np.asarray(d["act"], dtype=np.int64), np.asarray(d["rew"], dtype=np.float32), np.asarray(d["done"], dtype=np.float32)
    n = (len(act) // n_env) * n_env
    n = min(n, (rb.buffer_size // 2) * n_env)            # at most half of the buffer, so new play still counts most
    for i in range(0, n, n_env):
        s = slice(i, i + n_env)
        rb.add(obs[s], nxt[s], act[s], rew[s], done[s], [{} for _ in range(n_env)])
    return n


def parse() -> argparse.Namespace:
    ap = argparse.ArgumentParser()
    ap.add_argument("--steps", type=int, default=1_000_000, help="total steps, including those before --resume")
    ap.add_argument("--opponent", default="random-valid")
    ap.add_argument("--envs", type=int, default=4, help="games played in parallel")
    ap.add_argument("--turns", type=int, default=200)
    ap.add_argument("--eval-every", type=int, default=50_000)
    ap.add_argument("--eval-matches", type=int, default=40, choices=range(1, 41), metavar="1-40")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--name", default=None)
    ap.add_argument("--mask", action="store_true", help="train on valid actions only (not the SRS setting)")
    ap.add_argument("--resume", action="store_true", help="continue this run if it was started before")
    ap.add_argument("--max-minutes", type=float, default=0, help="stop and keep the best model after this long (0: no limit)")
    ap.add_argument("--prefill", default=None, help="JSON of transitions from collected games (tools/games-to-transitions.mjs) put in the replay buffer first")
    ap.add_argument("--self-play", default=None, metavar="MODEL.json",
                    help="add the opponent 'self': starts as this model file, then a copy of the agent at every validation (SRS D-06, optional)")
    ap.add_argument("--init-from", default=None, metavar="MODEL.json",
                    help="start from this site model's weights instead of random ones (exploration then starts at 0.2)")
    ap.add_argument("--opponent-eps", type=float, default=0.05, help="chance that a model opponent plays a random valid action in training")
    ap.add_argument("--time-cost", type=float, default=None, help="r_time per step (SRS Table 10 configurable; default from the config, -0.01)")
    ap.add_argument("--no-export", action="store_true", help="keep the best model in runs/ only, not in ../models/ (auto_train.py decides)")
    a = ap.parse_args()
    a.name = a.name or f"{a.opponent}-{a.steps // 1000}k"
    return a


def main():
    a = parse()
    out = Path(__file__).resolve().parent / "runs" / a.name
    out.mkdir(parents=True, exist_ok=True)
    can_resume = (out / "resume.json").exists()
    if can_resume and not a.resume:
        sys.exit(f"Run '{a.name}' already exists. Add --resume to continue it, or choose another --name.")
    best = -1.0
    if can_resume:
        saved = json.loads((out / "resume.json").read_text(encoding="utf-8"))
        best = saved.pop("best")
        vars(a).update(saved)
    keep_awake()

    a.self_path = None
    if a.self_play:
        if "self" not in a.opponent.split(","):
            a.opponent += ",self"
        snap = out / "self.json"
        if not snap.exists():                                 # a resumed run keeps its last copy
            snap.write_text(Path(a.self_play).read_text(encoding="utf-8"), encoding="utf-8")
        a.self_path = str(snap)
    reward = {"timeCost": a.time_cost} if a.time_cost is not None else None
    venv = NodeVecEnv(a.envs, TrainingSeeds, opponent=a.opponent, turn_limit=a.turns, self_path=a.self_path,
                      opponent_eps=a.opponent_eps if any(o.startswith(("model:", "file:", "self")) for o in a.opponent.split(",")) else 0.0,
                      reward=reward)
    venv.seed(a.seed)
    Algo = MaskedDQN if a.mask else DQN
    if can_resume:
        model = Algo.load(out / "last_model.zip", env=venv, device="cpu")
        model.load_replay_buffer(out / "replay_buffer.pkl")
        venv.seed(a.seed + model.num_timesteps)               # new matches, not the first ones again
        print(f"Continuing from step {model.num_timesteps:,} (best so far {max(best, 0):.0%}).", flush=True)
    else:
        # SB3 counts train_freq in calls, and one call plays --envs steps. Without gradient_steps=envs,
        # 4 parallel games would give the network only a quarter of the planned updates.
        model = Algo("MlpPolicy", venv, learning_rate=1e-4, buffer_size=100_000, learning_starts=1_000, batch_size=64,
                     gamma=0.99, train_freq=TRAIN_FREQ, gradient_steps=a.envs, target_update_interval=1_000,
                     exploration_fraction=0.2, exploration_final_eps=0.05, policy_kwargs={"net_arch": [128, 128]},
                     exploration_initial_eps=0.2 if a.init_from else 1.0, seed=a.seed, verbose=0, device="cpu")
        if a.init_from:
            load_asgl(model, json.loads(Path(a.init_from).read_text(encoding="utf-8")))
            print(f"Starting from the weights of {Path(a.init_from).name}.", flush=True)

    if a.prefill and not can_resume:
        print(f"Replay buffer: {prefill(model, Path(a.prefill)):,} transitions from collected games.", flush=True)
    status = RunStatus(out, a.name, targetSteps=a.steps, opponent=a.opponent, turnLimit=a.turns, mask=a.mask)
    cb = EvalAndKeepBest(a, out, status, best)
    print(f"SB3 DQN: {a.steps:,} steps vs {a.opponent}, {a.envs} game(s) in parallel. Ctrl+C stops and saves.", flush=True)
    try:
        if model.num_timesteps < a.steps:
            model.learn(total_timesteps=a.steps - model.num_timesteps, callback=cb, reset_num_timesteps=not can_resume)
        final = {}
        if (out / "best_model.zip").exists():
            print("Playing the 100 test seeds with the best model...", flush=True)
            wr = evaluate(Algo.load(out / "best_model.zip", device="cpu"), a.opponent, a.turns, TEST_SEEDS)
            lo, hi = wilson(wr, len(TEST_SEEDS))
            final = {"testWinRate": wr, "testLo": lo, "testHi": hi}
            print(f"TEST win rate {wr:.0%} (95% CI {lo:.0%}-{hi:.0%}) on 100 unseen matches.")
        status.update("done", step=model.num_timesteps, **final)
    except KeyboardInterrupt:
        print("\nStopping, saving...", flush=True)
        save_checkpoint(model, out, cb.best, a)
        status.update("stopped", step=model.num_timesteps)
        print(f"Saved at step {model.num_timesteps:,}. Run the same command with --resume to continue.")
    except Exception as e:
        status.update("failed", step=model.num_timesteps, error=f"{type(e).__name__}: {e}"[:300])
        raise
    finally:
        venv.close()
    print(f"Best validation win rate {max(cb.best, 0):.0%}. Files in {out}; the site model is in ../models/.")


if __name__ == "__main__":
    main()
# endregion
