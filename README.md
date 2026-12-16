# AI Strategy Game Lab

An interactive, browser-based educational sandbox for the *AI-Based Strategy Game with Reinforcement Learning and Pathfinding* university project.

**Live site:** https://dormandel.github.io/AIStrategyGameLab/

> This website is a separate educational prototype. It does not replace the official Python / Pygame / Gymnasium implementation and does not extend the approved academic scope. The submitted SRS v1.8 is the source of truth; this site only references its sections. No trained model runs here: scripted opponents are fixed rule-based policies, and every Q-value shown is labelled synthetic.

## Sections

| View | What it does |
|---|---|
| **Playground** | Playable 16 × 16 turn-based match: human (3 commands per phase) against a scripted opponent (1 strategic action per phase). Selection, route preview before confirming, command budget, rejected-command reason codes, End Phase (Enter), seeds, dynamic obstacles, opponent choice and a spectator mode. |
| **Pathfinding Lab (M5)** | Real A* with Manhattan heuristic and deterministic tie-breaking. Paint obstacles, move start and goal, step through the open and closed sets, compare the original and the re-planned route, simulate map changes and run the NFR-P-01 benchmark in the browser. |
| **AI Lab (M6)** | Agent–environment loop, the 41 observation values in six groups (live from the Playground state), the live action-validity mask, a 41 → 128 → 128 → 10 network with **synthetic** (untrained, random) weights, and a reward calculator using the exact SRS 4.5.4 formula. |
| **Game Rules** | Object types, turn versus phase, human commands versus AI actions, the 8-step phase sequence, victory, reason codes and opponents. |
| **Architecture** | Layers, the proposed M1–M12 module architecture (SDD proposal, not an SRS requirement), M5 and M6 interfaces, SRS traceability and documented deviations. |
| **Experiments** | Training / validation / testing with disjoint seeds (40 validation, 100 test), ε-greedy schedule, replay buffer and checkpoints, matches × turns calculator, Wilson intervals, evaluation targets, and a scripted-baseline tournament measured on this prototype. |

## Run locally

No build step and no dependencies. Serve the folder with any static server (ES modules do not load from `file://`):

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Tests

Core logic and pathfinding run headless under Node 18+ (no packages needed):

```bash
npm test        # or: node --test tests/*.test.js
```

## Structure

```
index.html            single-page shell, six views
css/main.css          design system (dark, glass panels, Heebo)
js/config.js          all game parameters (SRS Table 7, Table 10, 4.5.5)
js/core/              game state, rules, map generation, seeded RNG, headless runner (no DOM)
js/pathfinding/       A* and distance fields (M5)
js/ai/                features (41), action mask + executor, reward, synthetic DQN helpers (M6)
js/policies/          Random-Valid, Rush, Turtle
js/ui/                views and canvas renderer
tests/                node:test suites
docs/                 SRS traceability and deviations
assets/pack/          visual handoff diagrams (educational reconstructions)
```

The game core and pathfinding import nothing from `js/ui` (SRS 4.3, NFR-M-01).

See [docs/SRS_TRACEABILITY.md](docs/SRS_TRACEABILITY.md) for traceability, deviations and known limitations.

Fonts: Heebo via Google Fonts (SIL Open Font License).
