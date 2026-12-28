"""DQN that never tries or values an action the rules forbid (web option, not the SRS setting).

SRS FR-RL-05 trains WITHOUT a mask: an invalid action runs as WAIT with a penalty. Use this class to compare.
Observation values 31-40 are the validity mask itself, so the replay buffer already holds everything needed.
"""
from __future__ import annotations

import numpy as np
import torch as th
from stable_baselines3 import DQN
from torch.nn import functional as F

MASK = slice(31, 41)


class MaskedDQN(DQN):
    # region choosing actions
    def _pick(self, obs: np.ndarray, explore: bool) -> np.ndarray:
        """One valid action per game: random while exploring, otherwise the highest Q among the valid ones."""
        valid = obs[:, MASK] > 0.5
        if explore:
            scores = np.random.rand(*valid.shape)
        else:
            with th.no_grad():
                scores = self.q_net(th.as_tensor(obs, device=self.device)).cpu().numpy()
        return np.where(valid, scores, -np.inf).argmax(axis=1)

    def _sample_action(self, learning_starts, action_noise=None, n_envs=1):
        warmup = self.num_timesteps < learning_starts
        a = self._pick(self._last_obs, warmup or np.random.rand() < self.exploration_rate)
        return a, a
    # endregion

    # region learning
    def train(self, gradient_steps: int, batch_size: int = 100) -> None:
        """SB3's DQN update with two changes: the next action is valid, and it is Double DQN
        (the online network chooses the next action, the target network gives its value)."""
        self.policy.set_training_mode(True)
        self._update_learning_rate(self.policy.optimizer)
        for _ in range(gradient_steps):
            d = self.replay_buffer.sample(batch_size)
            with th.no_grad():
                q_next = self.q_net(d.next_observations).masked_fill(d.next_observations[:, MASK] < 0.5, -th.inf)
                best = q_next.argmax(dim=1, keepdim=True)
                target = d.rewards + (1 - d.dones) * self.gamma * self.q_net_target(d.next_observations).gather(1, best)
            loss = F.smooth_l1_loss(self.q_net(d.observations).gather(1, d.actions.long()), target)
            self.policy.optimizer.zero_grad()
            loss.backward()
            th.nn.utils.clip_grad_norm_(self.policy.parameters(), self.max_grad_norm)
            self.policy.optimizer.step()
        self._n_updates += gradient_steps
        self.logger.record("train/n_updates", self._n_updates, exclude="tensorboard")
    # endregion
