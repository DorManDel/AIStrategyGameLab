"""Several games at once from ONE Python process.

SubprocVecEnv starts a full Python + PyTorch process per game, only to wait for Node. The games already run in
their own Node processes, so this class sends an action to every game first and collects the answers second:
the games still run in parallel, without the extra Python processes and their memory.
"""
from __future__ import annotations


import numpy as np
from stable_baselines3.common.vec_env.base_vec_env import VecEnv

from strategy_env import StrategyEnv


class NodeVecEnv(VecEnv):
    # region setup
    def __init__(self, n: int, env_class=StrategyEnv, opponent: str = "random-valid", **kwargs):
        """`opponent` may be a comma-separated list; the games then share the opponents between them."""
        names = opponent.split(",")
        self.envs = [env_class(opponent=names[i % len(names)], **kwargs) for i in range(n)]
        super().__init__(n, self.envs[0].observation_space, self.envs[0].action_space)
    # endregion

    # region stepping
    def reset(self) -> np.ndarray:
        obs = []
        for i, env in enumerate(self.envs):
            o, self.reset_infos[i] = env.reset(seed=self._seeds[i])
            obs.append(o)
        self._reset_seeds()                       # the seeds given by seed() are used once
        self._reset_options()
        return np.stack(obs)

    def step_async(self, actions: np.ndarray) -> None:
        """Send every action without waiting, so all the Node processes compute together."""
        for env, a in zip(self.envs, actions):
            env.send({"cmd": "step", "action": int(a)})

    def step_wait(self):
        """Collect the answers. A finished game restarts at once, as every SB3 VecEnv does."""
        obs, rewards, dones, infos = [], [], [], []
        for i, env in enumerate(self.envs):
            o, r, terminated, truncated, info = env.unpack_step(env.receive())
            done = terminated or truncated
            if done:
                info["terminal_observation"] = o
                info["TimeLimit.truncated"] = truncated and not terminated
                o, self.reset_infos[i] = env.reset()
            obs.append(o); rewards.append(r); dones.append(done); infos.append(info)
        return np.stack(obs), np.array(rewards, dtype=np.float32), np.array(dones), infos

    def close(self) -> None:
        for env in self.envs:
            env.close()
    # endregion

    # region methods that VecEnv requires
    def get_attr(self, attr_name, indices=None):
        return [getattr(self.envs[i], attr_name) for i in self._get_indices(indices)]

    def set_attr(self, attr_name, value, indices=None):
        for i in self._get_indices(indices):
            setattr(self.envs[i], attr_name, value)

    def env_method(self, method_name, *args, indices=None, **kwargs):
        return [getattr(self.envs[i], method_name)(*args, **kwargs) for i in self._get_indices(indices)]

    def env_is_wrapped(self, wrapper_class, indices=None):
        return [False for _ in self._get_indices(indices)]
    # endregion
