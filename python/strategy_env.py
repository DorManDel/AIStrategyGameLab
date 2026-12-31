"""Gymnasium environment over the site's game (tools/env-server.mjs).

The rules live in one place, the JavaScript core of the site; this class only drives it through a Node
subprocess, one JSON line per call. It follows the Gymnasium API that the project's M6 uses
(reset(seed=...), step -> obs, reward, terminated, truncated, info; Box(0, 1, (41,)), Discrete(10)), so
Stable-Baselines3 can train on it. It is a prototype harness, not the project's Python M6.
"""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import gymnasium as gym
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SERVER = ROOT / "tools" / "env-server.mjs"


class StrategyEnv(gym.Env):
    metadata = {"render_modes": []}

    def __init__(self, opponent: str = "random-valid", side: str | int = "alternate", turn_limit: int = 200,
                 dynamic: bool = True, mode: str = "training", node: str = "node", self_path: str | None = None,
                 opponent_eps: float = 0.0, reward: dict | None = None):
        super().__init__()
        self.observation_space = gym.spaces.Box(0.0, 1.0, (41,), np.float32)
        self.action_space = gym.spaces.Discrete(10)
        self._p = subprocess.Popen([node, str(SERVER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                   text=True, bufsize=1, cwd=ROOT, env={**os.environ})
        msg = {"cmd": "init", "opponent": opponent, "side": side, "turnLimit": turn_limit, "dynamic": dynamic, "mode": mode,
               "opponentEps": opponent_eps}
        if self_path:
            msg["selfPath"] = str(self_path)          # opponent 'self': a frozen copy of the agent (self-play, SRS D-06)
        if reward:
            msg["reward"] = reward                    # configurable reward parameters (SRS 4.5.4 Table 10)
        self._call(msg)
        self.last_mask = np.ones(10, dtype=np.int8)

    def _call(self, msg: dict) -> dict:
        self.send(msg)
        return self.receive()

    def send(self, msg: dict) -> None:
        self._p.stdin.write(json.dumps(msg) + "\n")
        self._p.stdin.flush()

    def receive(self) -> dict:
        line = self._p.stdout.readline()
        if not line:
            raise RuntimeError("env-server stopped")
        out = json.loads(line)
        if "error" in out:
            raise RuntimeError(out["error"])
        return out

    def _obs(self, out: dict) -> np.ndarray:
        obs = np.asarray(out["obs"], dtype=np.float32)
        self.last_mask = np.asarray(out["info"]["mask"], dtype=np.int8)
        return obs

    def reset(self, *, seed: int | None = None, options: dict | None = None):
        super().reset(seed=seed)
        # A given seed is the match seed (reproducible); without one, draw it from the env's np_random.
        match_seed = int(seed) if seed is not None else int(self.np_random.integers(1, 1_000_000))
        return self.reset_match(match_seed)

    def reset_match(self, match_seed: int):
        """Start the match with this seed, without touching the env's random generator."""
        out = self._call({"cmd": "reset", "seed": match_seed})
        obs = self._obs(out)
        info = dict(out["info"], action_mask=self.last_mask, map_seed=match_seed)
        return obs, info

    def step(self, action):
        return self.unpack_step(self._call({"cmd": "step", "action": int(action)}))

    def unpack_step(self, out: dict):
        """Turn the server's answer to a step into Gymnasium's five values."""
        obs = self._obs(out)
        info = dict(out["info"], action_mask=self.last_mask)
        return obs, float(out["reward"]), bool(out["terminated"]), bool(out["truncated"]), info

    def set_self(self, path: str) -> None:
        """Replace the 'self' opponent with a newer copy of the agent."""
        self._call({"cmd": "setSelf", "path": str(path)})

    def action_masks(self) -> np.ndarray:
        return self.last_mask.astype(bool)

    def close(self):
        if self._p and self._p.poll() is None:
            try:
                self._p.stdin.write(json.dumps({"cmd": "close"}) + "\n")
                self._p.stdin.flush()
                self._p.wait(timeout=5)
            except (OSError, ValueError, subprocess.TimeoutExpired):   # Ctrl+C already ended Node, or it hangs
                self._p.kill()
        self._p = None
