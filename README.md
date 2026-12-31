# AI Strategy Game Lab

An interactive, browser-based educational sandbox for the *AI-Based Strategy Game with Reinforcement Learning and Pathfinding* university project.

**Live site:** https://dormandel.github.io/AIStrategyGameLab/

> This website is a separate educational prototype. It does not replace the official Python / Pygame / Gymnasium implementation and does not extend the approved academic scope. The submitted SRS v1.8 is the source of truth; this site only references its sections. Scripted opponents are fixed rule-based policies. The AI Lab can train a small DQN in the browser; it is labelled as browser-trained and is not the project's Stable-Baselines3 model. Untrained Q-values are labelled synthetic.

## Sections

| View | What it does |
|---|---|
| **Playground** | Playable 16 × 16 turn-based match for phone, tablet and desktop, with a first-visit tutorial, a next-step hint, order slots with undo and idle-unit markers: human (3 commands per phase) against a scripted opponent (1 strategic action per phase). Selection, route preview before confirming, command budget, rejected-command reason codes, End Phase (Enter), seeds, dynamic obstacles, opponent choice and a spectator mode. |
| **Pathfinding Lab (M5)** | Real A* with Manhattan heuristic and deterministic tie-breaking. Paint obstacles, move start and goal, step through the open and closed sets, compare the original and the re-planned route, simulate map changes and run the NFR-P-01 benchmark in the browser. |
| **AI Lab (M6)** | **Train a real DQN in your browser** (Web Worker, live learning curves, validation on unseen seeds, best checkpoint, play or watch the trained model, download/load JSON). Agent–environment loop, the 41 observation values in six groups (live from the Playground state), the live action-validity mask, a 41 → 128 → 128 → 10 network showing synthetic or browser-trained Q-values, and a reward calculator using the exact SRS 4.5.4 formula. |
| **Training** | Train in the browser, Autoplay & collect, knockout league, **Campaign** (10 levels with stars), **Leaderboard** with an Elo rating and "For my level" opponent, nightly results with a progress chart. |
| **Sandbox** *(outside the SRS)* | 2–6 armies, no turn limit, balanced maps, a tech tree (Stables → Knights, Workshop → Catapults, Forge), trained models as commanders, 2D or 3D. |
| **Friends** *(outside the SRS)* | Rooms over WebSockets (Cloudflare Durable Object): join from a link with just a name, command a kingdom (select units, move, attack), fog of war, chat with emoji, original stickers and GIPHY, kingdom pictures, coach; or a **Duel 1 on 1** on the assignment's game, in lockstep. |
| **Game Rules** | Object types, turn versus phase, human commands versus AI actions, the 8-step phase sequence, victory, reason codes and opponents. |
| **Architecture** | Layers, the proposed M1–M12 module architecture (SDD proposal, not an SRS requirement), M5 and M6 interfaces, SRS traceability and documented deviations. |
| **Experiments** | Training / validation / testing with disjoint seeds (40 validation, 100 test), ε-greedy schedule, replay buffer and checkpoints, matches × turns calculator, Wilson intervals, evaluation targets, and a scripted-baseline tournament measured on this prototype. |

## Extras outside the SRS

Clearly labelled on the site, none of them changes the assignment's game rules:
win-chance meter (`tools/train-winprob.mjs`, a small network on the collected games), coach (what the best model would do now, with an occlusion test for the reasons), Warlord Evolved (`tools/evolve-warlord.mjs`, a genetic search over Warlord's thresholds; it beats the SB3 model on unseen seeds, so it is also in the nightly opponent pool and in Autoplay), bot Elo ratings (`tools/rate-bots.mjs`), a report button for bugs and ideas (`POST /v1/feedback`), and a one-time question before any game is shared.

## Run locally

No build step and no dependencies. Serve the folder with any static server (ES modules do not load from `file://`):

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploying a change

GitHub Pages serves every file with `max-age=600`. So that a deploy shows at once and old and new modules are
never mixed, `index.html` loads each JS file through an import map with a content hash (`?v=...`). After changing
any JS or CSS file run `node tools/stamp.mjs` (`npm run stamp`); `tests/stamp.test.js` fails if it was forgotten.
The page itself may still be cached for up to 10 minutes: Ctrl+F5 loads the new one at once.

## Tests

Core logic and pathfinding run headless under Node 18+ (no packages needed):

```bash
npm test        # or: node --test tests/*.test.js
```

## 3D view (WebGL)

**3D view** in the Playground's setup (or `?view=gl`) draws the same match with three.js: light and soft shadows,
grass tiles, rocks and pine groves, gold crystals that shrink as a node empties, a keep with turrets and waving
flags, barracks, towers, scaffolding while building, and animated units (the CC0 robot model, see `CREDITS.md`):
they walk while moving, strike while harvesting, building or attacking, and fall when they die; Workers carry a
pick, Soldiers a spear and a shield in the team colour. Shots fly on an arc. It is loaded only when turned on
(three.js is in `js/vendor/three/`, about 200 KB gzipped).

Camera: drag to move, Shift+drag (or two fingers) to turn and tilt, wheel or pinch to zoom, **Ctrl+wheel to tilt**
from a low strategy-game angle up to straight above; buttons and keys as in 2.5D (Q/E turn 90°, F focus, V top,
H reset), plus **G follow** the selected unit and **O look through its eyes** (POV). Clicks pick cells by ray,
so orders work the same as on the 2D board.

## Replays and game logs

Every Playground match is recorded as its seed, settings and what each phase did (an AI phase: its strategic
action 0-9; a human phase: the orders that stood at End Phase, after undo). The game is deterministic, so this
rebuilds the match exactly. In the **Replays & game logs** card: watch from the start with a slider, step, play,
jump; copy a link (`?replay=...`, about 500 characters for a full 200-turn match); download or open a `.asglr`
file. Finished games stay in the browser (last 30; nothing is sent anywhere) and **Export game logs** saves them
as JSON Lines, one record per game: the data for learning from played games. Format: `js/core/replay.js`
(`asgl-replay-v1`, deflate-raw + base64url); tests in `tests/replay.test.js` check that a replay ends with the
same state hash as the match.

## 2.5D view

In the Playground, tick **2.5D view** (or open `?view=3d`, and `&turn=1..3` for another camera side): an isometric
board on grass with faceted rocks and tree groves (both are obstacles), gold crystal clusters that shrink as the
node empties and sparkle, a walled keep with turrets and a flag, barracks with a pitched roof, towers with
battlements, scaffolding while a structure is built, and figures: Workers with a pick that swings while they
harvest or build, Soldiers with shield and spear that thrust while attacking; legs step while units walk, shots
fly on an arc, the dead sink away. Every piece keeps its letter (W, S, B, K, T) as in the 2D view.
Drag moves the view; Shift+drag (or two fingers) turns it freely; the wheel or a pinch zooms at the pointer.
Q / E (or the buttons) turn it to the next diagonal view, + / - zoom, F zooms to the selection (or your Base),
V looks from straight above, H resets. A drag never counts as a click; clicks still select cells. The art is drawn in
code. The 2D board stays the reference view; the rules, routes and highlights are the same in both
(`js/ui/iso.js`, tested in `tests/iso.test.js`).

## Automatic training (GitHub Actions)

`.github/workflows/nightly-train.yml` runs every night (and from **Actions > nightly-train > Run workflow**, with
steps, minutes and opponents): it trains an SB3 DQN against a mix of opponents (`random-valid,rush,turtle`; each
match draws one from its seed, as M6's `OpponentSampler`), then plays the new model and the current best on the
same 100 unseen test matches per opponent. Only if the new one wins more is it committed to `models/` and marked
`best` in `models/index.json`; the site shows it at once. Every round, promoted or not, is added to
`models/history.json`, and its table appears in the run's summary. By hand: `cd python && python auto_train.py`.

**Self-play (an optional extension in the SRS, D-06; on by default in the nightly round).** The scripted opponents
became too easy (the best model wins 90-100% against them), so `--self-play` starts the new model from the current
best one's weights and adds two opponents to the mix: the current best model, and `self`, a frozen copy of the agent
that is replaced by its newest version at every validation (opponent models play a random valid action 5% of the
time, for variety). The new model then plays the current best head to head on the 100 test seeds, sides alternating,
and is promoted only if it scores more than 55% there (the best model scores 55% against itself) and loses at most 3
points of mean win rate against the scripted opponents. `--time-cost` changes r_time, one of the configurable
reward parameters of SRS Table 10; the default stays the config value (-0.01). The rules and the reward formula are
unchanged.

**Imitation of your play.** A human phase is a set of orders to single units, so each one is labelled with the
closest of the 10 actions (`js/ai/imitate.js`: attack the Base > attack units > Barracks > Tower > Soldier > Worker >
gather > Soldiers sent home = DEFEND; no orders = WAIT; plain moves elsewhere are left out). In the browser, your
personal model trains on those phases at the end of each match with the TD loss plus DQfD's large-margin loss, so it
leans towards what you did; the nightly round puts them in the replay buffer as demonstrations (TD loss only).
Labelling data changes no rule.
`tests.yml` runs the JS tests on every push.

## Training center, orders, sound

The **Training** tab gathers every way the models learn: train a small DQN in this browser (live curves), Autoplay
(collect games while the tab is open; each of the latest matches has **Replay** and **3D** buttons that open it in
the Playground), and the nightly GitHub training with its rounds and the collected games. Lists scroll inside their
card, so the page does not grow.

An order lasts over as many phases as it needs (a unit moves 3 cells per phase and keeps its goal). The
"Since your last phase" card lists the orders that ended and why: destination reached, target destroyed, Gold node
empty, or no route any more (then the unit is idle). Since 30.12 (movement rules version 2, kept in each replay as `mv`): a crowded destination does not
drop a group order, your own units that are not travelling step aside for a moving unit, and a unit blocked by
other units for 6 phases stops at the nearest free cell. Replays made before keep the original rules. Remaining routes are drawn in 2D, 2.5D and 3D.

Sound (🔊 in the HUD, off by default) is synthesized with the Web Audio API: orders, phase end, hits, building,
training, deaths, map changes, win and loss, over a soft wind ambience with an occasional bird.

## Autoplay and collected games

**AI Lab > Autoplay** plays matches between the site's trained models and the scripted opponents in a background
thread, one after another, for as long as the tab stays open (about 0.1-0.3 s of compute per 200-turn match; the
speed setting spaces them out). With **Share finished games** on (off by default; the same switch is in the
Playground's Replays card for games you play), each finished match is sent to the collector: its replay code, who
played, the winner and the last turn, plus a random id the browser made for itself. No name, account or IP is kept.

`collector/` is that server: a Cloudflare Worker with a D1 database (`wrangler deploy` from that folder). It takes
games only from the site's origin, gives public totals at `/v1/stats`, and gives the games themselves only with the
read key (`COLLECTOR_READ_KEY`, a GitHub secret). Every night `tools/pull-games.mjs` downloads the new games,
replays each one, keeps only those that rebuild to the recorded end and winner, appends them to
`data/games/<month>.jsonl` and updates `data/games/summary.json` (win rates per pairing). AI-vs-AI games measure
how the models do against each opponent; games people play are the data for imitation learning later.

## Long training runs (a window that keeps running)

Two ways, both save the best model to `models/`, and the site lists every model there as a player
(Playground setup: pick a model for each side, so two trained models can play each other).

```bash
# JavaScript DQN of the site, several runs in parallel (worker threads); Ctrl+C stops and keeps the checkpoints
node tools/train.mjs --runs 4 --steps 500000 --opponent random-valid

# Stable-Baselines3 DQN on the same game rules (Python 3.10+): pip install torch stable-baselines3 gymnasium pytest
cd python
python -m pytest -q tests              # check_env, the M6 contract, export equals PyTorch
python train_sb3.py --name rv-1m                 # 1,000,000 steps vs Random-Valid; Ctrl+C stops and saves
python train_sb3.py --name rv-1m --resume        # continue (after a crash: from the last validation)
python train_sb3.py --name rv-1m-mask --mask     # valid actions only + Double DQN (web option, not the SRS setting)
```

On Windows, double-click `python/train.cmd`: it opens its own window, and running it again continues the run.
At the end, the best model plays the 100 test seeds once. Quote that number, not the best validation result.

Each run writes `python/runs/<name>/status.json` (state, step, speed, time left, best win rate) and `history.jsonl`
(one line per validation), so a dashboard or an agent can follow it without touching the training. To see it on
[Clawd on Desk](https://github.com/rullerzhou-afk/clawd-on-desk), register a custom HTTP agent there and set
`CLAWD_AGENT_ID` to its ID before training.

`python/strategy_env.py` is a Gymnasium environment that drives the site's own rules through `tools/env-server.mjs`
(one JSON line per call), so there is one rule set. It is a prototype harness, not the project's Python M6.
`python/export_sb3.py` turns an SB3 model into the site's `asgl-mlp-v1` file.

## Structure

```
index.html            single-page shell, six views
css/main.css          design system (dark, glass panels, Heebo)
js/config.js          all game parameters (SRS Table 7, Table 10, 4.5.5)
js/core/              game state, rules, map generation, seeded RNG, headless runner (no DOM)
js/pathfinding/       A* and distance fields (M5)
js/ai/                features (41), action mask + executor, reward, env (reset/step), MLP + Adam, DQN trainer, Web Worker, model store (M6)
js/policies/          Random-Valid, Rush, Turtle
js/ui/                views and canvas renderer (board.js 2D, iso.js 2.5D)
tests/                node:test suites
tools/                train.mjs (headless DQN), env-server.mjs (rules for Python)
python/               Gymnasium env over the site's rules, SB3 DQN training, export, pytest
models/               trained models shown as players (models/index.json)
docs/                 SRS traceability and deviations
assets/pack/          visual handoff diagrams (educational reconstructions)
```

The game core and pathfinding import nothing from `js/ui` (SRS 4.3, NFR-M-01).

See [docs/SRS_TRACEABILITY.md](docs/SRS_TRACEABILITY.md) for traceability, deviations and known limitations.

Fonts: Heebo via Google Fonts (SIL Open Font License).
