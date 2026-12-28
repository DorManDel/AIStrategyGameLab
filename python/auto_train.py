"""Trains by itself: round after round, a challenger tries to beat the champion.

    python auto_train.py --hours 7              # train for seven hours, then stop
    python auto_train.py --hours 7 --publish    # and push every new champion to the branch auto/league

One round:
  1. Train a challenger. Most start from the champion and play against Random-Valid AND the champion itself;
     every fourth one starts from nothing, so the search does not get stuck.
  2. Test on matches that nobody has seen: new seeds every round, the same ones for both models.
  3. The challenger becomes champion only if it clearly beats the champion head to head (the whole 95% interval is
     above 50%) and does not lose ground against Random-Valid. Otherwise it is thrown away.

So the champion does not get worse by chance, and a round without improvement costs only time.
Every round is written to runs/league/league.jsonl. --publish never touches main or your working folder.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

from stable_baselines3 import DQN

from export_sb3 import export
from train_sb3 import evaluate, keep_awake, wilson

HERE = Path(__file__).resolve().parent
LEAGUE = HERE / "runs" / "league"
CHAMPION, LOG = LEAGUE / "champion.zip", LEAGUE / "league.jsonl"
BRANCH = "auto/league"
NAME = "Champion"

# region recipes
RECIPES = [                                  # tried in turn; {champion} becomes the champion's file
    {"name": "improve", "init": True, "opponent": "random-valid,model:{champion}", "lr": 5e-5, "mask": False},
    {"name": "improve, mostly Random-Valid", "init": True, "opponent": "random-valid,random-valid,random-valid,model:{champion}", "lr": 2e-5, "mask": False},
    {"name": "fine-tune", "init": True, "opponent": "random-valid", "lr": 2e-5, "mask": False},
    {"name": "fresh start", "init": False, "opponent": "random-valid,model:{champion}", "lr": 1e-4, "mask": True, "longer": 2},
]


def gate_seeds(round_no: int, n: int) -> list[int]:
    """Training seeds are below 1,000,000, so these are never trained on. Every round gets its own."""
    return [1_000_000 + round_no * 1_000 + k for k in range(n)]


def wins_the_title(head: float, n: int, challenger: float, champion: float) -> bool:
    """Clearly better head to head, and not worse against Random-Valid (3 points are left for noise)."""
    return wilson(head, n)[0] > 0.5 and challenger >= champion - 0.03
# endregion


# region one round
def train(recipe: dict, a, round_no: int) -> Path | None:
    """Runs train_sb3.py as its own process and returns its best model."""
    name = f"league-{round_no:04d}"
    cmd = [sys.executable, str(HERE / "train_sb3.py"), "--name", name, "--no-site", "--no-test", "--resume", "--seed", str(1000 + round_no),
           "--steps", str(a.steps * recipe.get("longer", 1)), "--eval-every", str(a.eval_every), "--turns", str(a.turns),
           "--lr", str(recipe["lr"]), "--opponent", recipe["opponent"].format(champion=LEAGUE / "champion.json")]
    if recipe["mask"]: cmd.append("--mask")
    if recipe["init"]: cmd += ["--init", str(CHAMPION)]
    low = {"creationflags": subprocess.BELOW_NORMAL_PRIORITY_CLASS} if os.name == "nt" else {}      # the computer stays usable
    code = subprocess.run(cmd, cwd=HERE, **low).returncode
    best = HERE / "runs" / name / "best_model.zip"
    return best if code == 0 and best.exists() else None


def play_round(a, round_no: int) -> dict:
    recipe = RECIPES[(round_no - 1) % len(RECIPES)]
    print(f"\n=== Round {round_no}: {recipe['name']} ===", flush=True)
    start, best = time.time(), train(recipe, a, round_no)
    row = {"round": round_no, "at": datetime.now().isoformat(timespec="minutes"), "recipe": recipe["name"]}
    if best is None:
        return {**row, "result": "stopped"}
    seeds = gate_seeds(round_no, a.gate_matches)
    challenger, champion = DQN.load(best, device="cpu"), DQN.load(CHAMPION, device="cpu")
    head = evaluate(challenger, f"model:{LEAGUE / 'champion.json'}", a.turns, seeds)
    new, old = (evaluate(m, "random-valid", a.turns, seeds) for m in (challenger, champion))
    won = wins_the_title(head, len(seeds), new, old)
    if won:
        crown(best, {"round": round_no, "steps": int(challenger.num_timesteps), "opponent": "random-valid", "opponentId": "random-valid",
                     "winRate": new, "testN": len(seeds), "beatPreviousChampion": head, "turnLimit": a.turns})
    shutil.rmtree(best.parent, ignore_errors=True)
    print(f"Head to head {head:.0%}. Against Random-Valid: challenger {new:.0%}, champion {old:.0%}. "
          + ("NEW CHAMPION" if won else "The champion stays."), flush=True)
    return {**row, "headToHead": head, "vsRandomValid": new, "championVsRandomValid": old, "matches": len(seeds),
            "result": "new champion" if won else "champion stays", "minutes": round((time.time() - start) / 60)}


def crown(model: Path, meta: dict) -> None:
    """The model becomes the champion: a zip to train from and a JSON file to play against."""
    LEAGUE.mkdir(parents=True, exist_ok=True)
    if model != CHAMPION:
        if CHAMPION.exists():
            shutil.copy2(CHAMPION, LEAGUE / f"champion-before-{meta.get('round', 0)}.zip")
        shutil.copy2(model, CHAMPION)
    f = export(str(CHAMPION), NAME, meta, models=LEAGUE)
    f.replace(LEAGUE / "champion.json")
# endregion


# region publishing
def table(rows: list[dict]) -> str:
    pct = lambda v: "" if v is None else f"{v:.0%}"
    lines = ["# Automatic training", "", "Every round, a challenger tries to beat the champion on new, unseen matches. See `python/auto_train.py`.", "",
             "| Round | When | Recipe | Against the champion | Against Random-Valid | Champion against Random-Valid | Result |", "|---|---|---|---|---|---|---|"]
    lines += [f"| {r['round']} | {r['at']} | {r['recipe']} | {pct(r.get('headToHead'))} | {pct(r.get('vsRandomValid'))} | {pct(r.get('championVsRandomValid'))} | {r['result']} |"
              for r in reversed(rows)]
    return "\n".join(lines) + "\n"


def publish(rows: list[dict]) -> None:
    """Commits the champion and the table to auto/league from a separate checkout, and pushes. A failure is only reported."""
    site = LEAGUE / "site"
    git = lambda *args, at=site: subprocess.run(["git", *args], cwd=at, check=True, capture_output=True, text=True, timeout=120).stdout.strip()
    try:
        if not (site / ".git").exists():
            git("worktree", "prune", at=HERE)
            git("fetch", "origin", at=HERE)
            known = subprocess.run(["git", "rev-parse", "--verify", f"origin/{BRANCH}"], cwd=HERE, capture_output=True).returncode == 0
            git("worktree", "add", "-B", BRANCH, str(site), f"origin/{BRANCH}" if known else "origin/main", at=HERE)
        champion = json.loads((LEAGUE / "champion.json").read_text(encoding="utf-8"))
        meta = {**champion["meta"], "name": NAME}
        (site / "models" / "champion.json").write_text(json.dumps({**champion, "meta": meta}), encoding="utf-8")
        index = site / "models" / "index.json"
        models = [m for m in json.loads(index.read_text(encoding="utf-8"))["models"] if m["file"] != "champion.json"]
        models.insert(0, {"file": "champion.json", "name": NAME, **{k: meta.get(k) for k in ("steps", "opponent", "winRate")}})
        index.write_text(json.dumps({"models": models}), encoding="utf-8")
        (site / "LEAGUE.md").write_text(table(rows), encoding="utf-8")
        git("add", "models/champion.json", "models/index.json", "LEAGUE.md")
        if git("status", "--porcelain"):
            git("commit", "-m", f"League round {rows[-1]['round']}: {rows[-1]['result']}")
        git("push", "origin", BRANCH)
        print(f"Pushed to {BRANCH}.", flush=True)
    except (subprocess.SubprocessError, OSError, KeyError, ValueError) as e:
        print(f"Could not publish; training goes on. {getattr(e, 'stderr', None) or e}", flush=True)
# endregion


# region command line
def parse() -> argparse.Namespace:
    ap = argparse.ArgumentParser()
    ap.add_argument("--hours", type=float, default=7, help="start no new round after this time")
    ap.add_argument("--rounds", type=int, default=10**6)
    ap.add_argument("--steps", type=int, default=300_000, help="training steps in one round")
    ap.add_argument("--eval-every", type=int, default=25_000)
    ap.add_argument("--gate-matches", type=int, default=200, help="matches in each of the three tests (up to 1000)")
    ap.add_argument("--turns", type=int, default=200)
    ap.add_argument("--champion", default=str(HERE / "runs" / "rv-1m" / "best_model.zip"), help="the first champion")
    ap.add_argument("--publish", action="store_true")
    return ap.parse_args()


def main() -> None:
    a = parse()
    LEAGUE.mkdir(parents=True, exist_ok=True)
    if not CHAMPION.exists():
        if not Path(a.champion).exists():
            sys.exit(f"No first champion at {a.champion}. Train one with train_sb3.py, or pass --champion.")
        crown(Path(a.champion), {"round": 0, "opponent": "random-valid", "turnLimit": a.turns})
    lock = LEAGUE / "running.lock"
    try:
        handle = open(lock, "x")
    except FileExistsError:
        if time.time() - lock.stat().st_mtime < 3 * 3600:
            sys.exit(f"Another league is already running. If it is not, delete {lock}.")
        handle = open(lock, "w")             # left behind by a crash or a power cut
    keep_awake()
    rows = [json.loads(line) for line in LOG.read_text(encoding="utf-8").splitlines()] if LOG.exists() else []
    end, done = time.time() + a.hours * 3600, 0
    try:
        while time.time() < end and done < a.rounds:
            os.utime(lock)
            row = play_round(a, rows[-1]["round"] + 1 if rows else 1)
            if row["result"] == "stopped":
                print("The training process stopped. Run the same command to continue this round."); break
            rows.append(row); done += 1
            with open(LOG, "a", encoding="utf-8") as f:
                f.write(json.dumps(row) + "\n")
            if a.publish:
                publish(rows)
    except KeyboardInterrupt:
        print("\nStopped. The champion is safe, and the same command continues from here.")
    finally:
        handle.close(); lock.unlink(missing_ok=True)
    print(f"{done} rounds, {sum(r['result'] == 'new champion' for r in rows[len(rows) - done:])} new champions. Champion: {CHAMPION}")


if __name__ == "__main__":
    main()
# endregion
