# SRS traceability, deviations and limitations

Release: R0.1 + R0.2 + R0.3 (browser prototype). References point to SRS v1.8 section and requirement IDs; the SRS itself is not published here.

## Traceability

| SRS reference | Topic | Location | Status |
|---|---|---|---|
| 4.2, Table 7 | Default parameters | `js/config.js` | Implemented |
| 4.2.1 | Phase sequence, occupancy, combat priority, route persistence | `js/core/game.js` | Implemented |
| FR-GC-01..32 | Game core, score, reason codes | `js/core/game.js` | Implemented (see W-01..W-03) |
| FR-MP-01..06, 08 | Seeded symmetric map, connectivity, dynamic obstacles, map version | `js/core/map.js`, `game.js` | Implemented |
| FR-MP-07 | Predefined maps from file | — | Not implemented |
| FR-PF-01..07, 09, 11 | A*, no-route, blocked cells, re-validation, conflicts, route length, timing, attack cells | `js/pathfinding/astar.js`, `game.js`, `js/ui/pathlab.js` | Implemented |
| FR-PF-08, 10 | JPS and A*/JPS benchmark | — | Excluded from the initial release |
| FR-OP-01..04 | Random-Valid, Rush, Turtle | `js/policies/scripted.js` | Implemented, deterministic per seed |
| 4.5.2, FR-RL-02, 14 | 41-value observation, normalisation, defaults | `js/ai/features.js` | Implemented |
| 4.5.3, FR-RL-03..05 | Discrete(10), mask, executor rules, invalid → WAIT | `js/ai/actions.js` | Implemented |
| 4.5.4, FR-RL-06..08 | Reward and components | `js/ai/reward.js` | Implemented (calculator and one-step demo) |
| FR-RL-01, 10..12, FR-TR | Gymnasium env, SB3 training and evaluation | — | Python scope; explained, not run in the browser |
| FR-AI-02, 07 | Masked greedy choice, ties → lowest action | `js/ai/dqn.js` | Implemented with synthetic weights |
| FR-AI-05 | Spectator with speed control | `js/ui/playground.js` | Implemented (scripted vs scripted) |
| FR-UI-01..05, 08, 09 | Board, stats, selection, commands, route preview, End Phase + Enter, reasons, result | `js/ui/playground.js` | Implemented |
| FR-AN-01, 02 | Q-values with invalid actions marked, reward components | `js/ui/ailab.js` | Implemented with synthetic Q-values |
| FR-GC-14, NFR-R-02 | Determinism, state hash | `stateHash()`, tests | Implemented |
| DR-05 | 40 validation / 100 test seeds, disjoint | Experiments view | Explained |

## Deviations and interpretations

- **W-01 Training queue.** A structure can hold several queued units; one appears per owner phase, and queued units count towards the limits. The SRS does not specify a queue size.
- **W-02 Build cancellation.** Cost is refunded if the site becomes invalid before construction starts or the order is replaced. Lost if the Worker dies.
- **W-03 Spawn fallback.** If all cells next to a structure are occupied, the unit appears on the nearest free cell within route distance 2; otherwise training is delayed (FR-GC-17). Without it, a Barracks next to the Base frequently blocked training forever.
- **W-04 Observation divisors.** "Gold left in nodes" is divided by the total initial node Gold (18,000) so it is not always clipped. FR-RL-14 allows configured divisors.
- **W-05 Tower site ranking.** Manhattan distance to the closest enemy unit's A* route to the Base, then distance to the own Base, then cell index.
- **W-06 Map generator.** 12% obstacle density in mirrored wall segments; the two near resource nodes touch the starting Worker cells.
- **W-07 Pause / quit.** Human phases need no clock; pause and resume exist in spectator mode; Restart replaces quit-with-confirmation.
- **W-08 Web scope.** The SRS lists web deployment as out of scope for the System; this site is an educational companion only.
- **W-09 Builder.** BUILD actions may use a harvesting Worker if none is idle (Table 9 asks for an idle Worker). A Worker whose node is reachable but has no free cell keeps its order and waits, so it is not idle. Otherwise Turtle repeats EXPAND and can fail to build.
- **W-10 Attack conditions.** Rush and Turtle count queued Soldiers towards their 3 and 8 (Table 11 says "has at least"). Otherwise Soldiers crowding the Barracks can stop training below the threshold, and Turtle never attacks.

## Known limitations

- No trained agent, Gymnasium environment or Stable-Baselines3 in the browser; Q-values come from random weights and are labelled synthetic.
- The proposed M1–M12 module names (other than M5 Pathfinding and M6 Gymnasium Adapter) are reconstructed for this site and may differ from the team's SDD.
- Game balance is not established. In 40 matches per pair (seeds 1-20, both sides) Random-Valid beat Rush and Turtle every time, and Turtle beat Rush every time.
- No replay files, save/load, predefined maps, JPS or YAML validation.
- Timing in the Pathfinding Lab uses the browser's coarsened clock and batched runs; it is an indication, not an NFR-P-01 measurement on the reference machine.
