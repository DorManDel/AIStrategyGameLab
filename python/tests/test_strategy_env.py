"""Tests of the Gymnasium bridge: the SB3 environment checker and the contract of M6 (FR-RL-01, 02, 05, 10)."""
import numpy as np
import pytest
from stable_baselines3.common.env_checker import check_env

from strategy_env import StrategyEnv


@pytest.fixture
def env():
    e = StrategyEnv()
    yield e
    e.close()


def test_check_env_passes(env):
    check_env(env, warn=True, skip_render_check=True)      # FR-RL-10


def test_observation_in_unit_box_and_mask_in_info(env):
    obs, info = env.reset(seed=7)
    assert obs.shape == (41,) and obs.dtype == np.float32
    assert ((obs >= 0) & (obs <= 1)).all()
    assert info["action_mask"][0] == 1                     # WAIT is always valid
    assert (obs[31:] == info["action_mask"]).all()         # features 31-40 are the mask


def test_invalid_action_runs_as_wait_with_penalty(env):
    env.reset(seed=7)
    _, r, _, _, info = env.step(2)                         # TRAIN_SOLDIER without a Barracks
    assert info["invalid"] and info["executed"] == 0
    assert r < -0.09                                       # invalid -0.1, time -0.01, small shaping


def test_same_seed_same_episode():
    a, b = StrategyEnv(), StrategyEnv()
    try:
        oa, _ = a.reset(seed=11); ob, _ = b.reset(seed=11)
        for act in [1, 5, 0, 3, 0, 0, 1]:
            ra = a.step(act); rb = b.step(act)
            assert np.array_equal(ra[0], rb[0]) and ra[1] == rb[1]
        assert np.array_equal(oa, ob)
    finally:
        a.close(); b.close()


def test_episode_terminates_at_the_turn_limit():
    e = StrategyEnv(turn_limit=30)
    try:
        e.reset(seed=3)
        term = trunc = False
        for _ in range(200):
            _, _, term, trunc, _ = e.step(0)          # WAIT until the turn limit decides
            if term or trunc:
                break
        assert term and not trunc                     # DR-04: the turn limit ends the episode
    finally:
        e.close()


def test_opponent_pool_draws_per_match_from_the_seed():
    e = StrategyEnv(opponent="rush,turtle")
    try:
        seen = {s: e.reset(seed=s)[1]["opponent"] for s in range(1, 13)}
        assert set(seen.values()) == {"rush", "turtle"}                     # both are drawn
        assert all(e.reset(seed=s)[1]["opponent"] == o for s, o in seen.items())   # same seed, same opponent
    finally:
        e.close()


def test_model_and_self_opponents_play():
    """Self-play (SRS D-06, optional): a site model file as the opponent, and 'self' replaced during training."""
    from pathlib import Path
    m = Path(__file__).resolve().parents[2] / "models" / "sb3-rv-1m.json"
    e = StrategyEnv(opponent="model:sb3-rv-1m,self", self_path=str(m), opponent_eps=0.1)
    try:
        seen = set()
        for seed in range(1, 9):
            _, info = e.reset(seed=seed)
            seen.add(info["opponent"])
            e.step(0)
        assert seen == {"model:sb3-rv-1m", "self"}
        e.set_self(str(m))
        e.step(0)
    finally:
        e.close()


def test_reward_override_changes_time_cost():
    a, b = StrategyEnv(), StrategyEnv(reward={"timeCost": -0.05})
    try:
        a.reset(seed=4); b.reset(seed=4)
        ra, rb = a.step(0)[1], b.step(0)[1]
        assert abs((ra - rb) - 0.04) < 1e-9
    finally:
        a.close(); b.close()
