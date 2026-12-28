"""The exported SB3 Q-network gives the same Q-values in the site's JavaScript MLP as in PyTorch."""
import json
import subprocess
from pathlib import Path

import numpy as np
from stable_baselines3 import DQN

from export_sb3 import export
from strategy_env import StrategyEnv, ROOT


def test_exported_q_values_match_pytorch(tmp_path):
    env = StrategyEnv()
    try:
        model = DQN("MlpPolicy", env, policy_kwargs={"net_arch": [128, 128]}, seed=3, device="cpu")
        model.save(tmp_path / "m.zip")
        f = export(str(tmp_path / "m.zip"), "test model", models=tmp_path)
        obs = [env.reset(seed=s)[0] for s in (5, 6, 7)]
    finally:
        env.close()
    q_torch = [model.q_net(model.q_net.obs_to_tensor(o)[0]).detach().numpy()[0] for o in obs]
    script = (f"import('{(ROOT / 'js/ai/nn.js').as_uri()}').then(m => {{"
              f"const net = m.MLP.fromJSON(JSON.parse(require('fs').readFileSync({json.dumps(str(f))}, 'utf8')));"
              f"console.log(JSON.stringify({json.dumps([o.tolist() for o in obs])}.map(x => Array.from(net.predict(x)))));}})")
    q_js = json.loads(subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True).stdout)
    for a, b in zip(q_torch, q_js):
        assert np.allclose(a, b, atol=1e-4), (a, b)
    assert json.loads(Path(f).read_text())["layers"] == [41, 128, 128, 10]
