"""The training loop: parallel games equal single games, the update ratio, valid-only training and resuming."""
import json
import sys

import numpy as np
from stable_baselines3 import DQN

import export_sb3
import train_sb3
from masked_dqn import MASK, MaskedDQN
from node_vec_env import NodeVecEnv
from train_sb3 import RESERVED, TrainingSeeds, wilson


def test_parallel_games_equal_single_games():
    venv = NodeVecEnv(3, TrainingSeeds, turn_limit=10)
    single = [TrainingSeeds(turn_limit=10) for _ in range(3)]
    try:
        venv.seed(5)
        obs = venv.reset()
        assert np.array_equal(obs, np.stack([e.reset(seed=5 + i)[0] for i, e in enumerate(single)]))
        rng, finished = np.random.default_rng(0), 0
        for _ in range(40):
            acts = rng.integers(0, 10, 3)
            obs, rew, done, infos = venv.step(acts)
            for i, e in enumerate(single):
                o, r, term, trunc, _ = e.step(acts[i])
                assert done[i] == (term or trunc) and np.isclose(rew[i], r)
                if done[i]:
                    finished += 1
                    assert np.array_equal(infos[i]["terminal_observation"], o)
                    o, _ = e.reset()
                assert np.array_equal(obs[i], o)
        assert finished >= 3
    finally:
        venv.close()
        for e in single:
            e.close()


def test_training_never_uses_reserved_seeds():
    class Fake(TrainingSeeds):
        def __init__(self): self.seen = []
        def reset_match(self, s): self.seen.append(s); return None, {}
    e = Fake()
    e.reset(seed=1)
    for _ in range(20_000):
        e.reset()
    assert not RESERVED & set(e.seen)


def test_mask_trains_on_valid_actions_only():
    venv = NodeVecEnv(2, TrainingSeeds, turn_limit=20)
    try:
        m = MaskedDQN("MlpPolicy", venv, learning_starts=50, batch_size=16, buffer_size=1000, gradient_steps=2, device="cpu")
        m.learn(400)
        b = m.replay_buffer
        valid = np.take_along_axis(b.observations[:b.pos][..., MASK], b.actions[:b.pos], axis=2)
        assert b.pos > 100 and (valid == 1).all()
    finally:
        venv.close()


def test_run_then_resume(tmp_path, monkeypatch):
    monkeypatch.setattr(train_sb3, "__file__", str(tmp_path / "train_sb3.py"))
    monkeypatch.setattr(train_sb3, "TEST_SEEDS", [20001, 20002])
    monkeypatch.setattr(train_sb3, "export", lambda z, n, meta: export_sb3.export(z, n, meta, models=tmp_path / "models"))
    base = ["train_sb3.py", "--name", "t", "--envs", "2", "--turns", "10", "--eval-every", "1000", "--eval-matches", "2"]
    monkeypatch.setattr(sys, "argv", base + ["--steps", "2000"])
    train_sb3.main()
    run = tmp_path / "runs" / "t"
    first = DQN.load(run / "last_model.zip")
    assert first.num_timesteps == 2000 and abs(first._n_updates - (2000 - 1000) / 4) <= 4     # 1 update per 4 steps
    monkeypatch.setattr(sys, "argv", base + ["--steps", "3000", "--resume"])
    train_sb3.main()
    assert DQN.load(run / "last_model.zip").num_timesteps == 3000
    status = json.loads((run / "status.json").read_text())
    assert status["state"] == "done" and status["step"] == 3000 and 0 <= status["testWinRate"] <= 1
    assert [json.loads(l)["step"] for l in (run / "history.jsonl").read_text().splitlines()] == [1000, 2000, 3000]


def test_wilson_interval():
    lo, hi = wilson(0.7, 10)
    assert round(lo, 2) == 0.40 and round(hi, 2) == 0.89
