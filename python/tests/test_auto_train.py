"""The league: models as opponents, when the title changes hands, and publishing without touching the working folder."""
import json
import subprocess

import numpy as np
from stable_baselines3 import DQN

import auto_train as league
from export_sb3 import export
from node_vec_env import NodeVecEnv
from strategy_env import StrategyEnv


def model_file(tmp_path, seed=1):
    env = StrategyEnv()
    DQN("MlpPolicy", env, policy_kwargs={"net_arch": [128, 128]}, seed=seed, device="cpu").save(tmp_path / "m.zip")
    env.close()
    return export(str(tmp_path / "m.zip"), "m", models=tmp_path)


def test_a_model_can_be_the_opponent(tmp_path):
    f = model_file(tmp_path)
    venv = NodeVecEnv(2, opponent=f"random-valid,model:{f}", turn_limit=5)
    try:
        venv.seed(1); venv.reset()
        ends = sum(venv.step(np.zeros(2, dtype=int))[2] for _ in range(12))
        assert (ends >= 2).all()                         # both games, one per opponent, play to the end
    finally:
        venv.close()


def test_the_title_needs_a_clear_win():
    assert league.wins_the_title(0.60, 200, 0.85, 0.82)
    assert not league.wins_the_title(0.55, 200, 0.85, 0.82)     # could be luck
    assert not league.wins_the_title(0.70, 200, 0.70, 0.82)     # forgot how to beat Random-Valid


def test_every_round_has_new_seeds_outside_training():
    a, b = league.gate_seeds(1, 1000), league.gate_seeds(2, 1000)
    assert min(a) >= 1_000_000 and not set(a) & set(b)


def test_publish_uses_its_own_branch_and_folder(tmp_path, monkeypatch):
    run = lambda *a, at: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *a], cwd=at, check=True, capture_output=True, text=True).stdout
    remote, repo = tmp_path / "remote.git", tmp_path / "repo"
    run("init", "-q", "--bare", "-b", "main", str(remote), at=tmp_path); run("init", "-q", "-b", "main", str(repo), at=tmp_path)
    (repo / "models").mkdir(); (repo / "models" / "index.json").write_text('{"models": [{"file": "old.json"}]}'); (repo / ".gitignore").write_text("python/runs/\n")
    run("config", "user.name", "t", at=repo); run("config", "user.email", "t@t", at=repo)
    run("add", ".", at=repo); run("commit", "-qm", "start", at=repo); run("remote", "add", "origin", str(remote), at=repo); run("push", "-q", "origin", "main", at=repo)
    here = repo / "python"; lg = here / "runs" / "league"; lg.mkdir(parents=True)
    (lg / "champion.json").write_text(json.dumps({"W": [], "meta": {"winRate": 0.8, "steps": 5}}))
    monkeypatch.setattr(league, "HERE", here); monkeypatch.setattr(league, "LEAGUE", lg)
    row = {"round": 1, "at": "x", "recipe": "improve", "result": "new champion", "headToHead": 0.6}
    league.publish([row]); league.publish([row, {**row, "round": 2}])
    assert run("rev-list", "--count", "main..auto/league", at=remote).strip() == "2"
    index = json.loads(run("show", "auto/league:models/index.json", at=remote))
    assert [m["file"] for m in index["models"]] == ["champion.json", "old.json"]
    assert run("status", "--porcelain", at=repo) == "" and run("branch", "--show-current", at=repo).strip() == "main"
    run("remote", "set-url", "origin", str(tmp_path / "gone"), at=repo)
    league.publish([row, row, row])                      # offline: reported, not raised
