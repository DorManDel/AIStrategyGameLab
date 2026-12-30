// Central game configuration.
// Values are the initial defaults from SRS v1.8 Table 7, Table 10 and Section 4.5.
// The SRS states these are tunable defaults kept in configuration (Section 1.5).

export const CONFIG = Object.freeze({
  map: {
    width: 16,
    height: 16,
    minSize: 8,
    maxSize: 32,
    obstacleDensity: 0.12,        // prototype choice; the SRS does not fix a density
    resourceNodes: 6,
    goldPerNode: 3000,
    maxHarvestersPerNode: 2,
    generationAttempts: 10,       // UC-01 alt. flow 5a
  },
  // Movement rules version. 1: the original rules (old replays). 2 (30.12): a crowded destination does not drop
  // the order, own units that are not travelling step aside, and a unit blocked for 6 phases stops near its goal.
  movement: { version: 2 },
  dynamicObstacles: {
    enabled: true,                // FR-MP-06: can be switched off
    everyNTurns: 5,               // FR-MP-03
    maxToggles: 3,
  },
  match: {
    turnLimit: 200,               // FR-GC-13
    humanCommandsPerPhase: 3,     // FR-GC-20
    aiActionsPerPhase: 1,         // FR-GC-26
    startingWorkers: 3,
    startingGold: 200,            // FR-GC-03
    secondMoverBonusGold: 50,     // FR-GC-31
  },
  units: {
    worker:  { cost: 50, hp: 20, attack: 2,  move: 3, range: 1, harvest: 10, limit: 12 },
    soldier: { cost: 80, hp: 40, attack: 10, move: 3, range: 1, limit: 12 },
  },
  structures: {
    base:     { cost: 0,   hp: 300, limit: 1 },
    barracks: { cost: 150, hp: 150, limit: 2 },
    tower:    { cost: 120, hp: 120, attack: 12, range: 3, limit: 3 },
  },
  score: {                         // FR-GC-29
    baseWeight: 1,
    valueWeight: 0.5,
    goldWeight: 0.02,
  },
  reward: {                        // SRS 4.5.4, Table 10
    lambda: 0.5,
    gamma: 0.99,
    phiWeights: { E: 0.4, A: 0.3, S: 0.1, B: 0.2 },
    timeCost: -0.01,
    invalidPenalty: -0.1,
    win: 10,
    loss: -10,
    draw: 0,
  },
  observation: {                   // SRS 4.5.2 normalisation divisors (FR-RL-14)
    goldDivisor: 1000,
    nearRadius: 5,                 // "near own Base" / "within 5 cells"
  },
  training: {                      // SRS 4.5.5 initial settings (not used in the browser)
    timesteps: 500000,
    replayBuffer: 100000,
    batchSize: 64,
    learningRate: 1e-4,
    targetUpdate: 1000,
    epsilonStart: 1.0,
    epsilonEnd: 0.05,
    epsilonFraction: 0.2,
    checkpointInterval: 50000,
    hidden: [128, 128],
  },
  evaluation: {                    // DR-05, FR-TR-10
    validationSeeds: 40,
    testSeeds: 100,
    matchesPerOpponent: 100,
    trainingSeeds: 5,
  },
});

export const ACTIONS = Object.freeze([
  'WAIT', 'TRAIN_WORKER', 'TRAIN_SOLDIER', 'BUILD_BARRACKS', 'BUILD_TOWER',
  'EXPAND', 'ATTACK_UNITS', 'ATTACK_BASE', 'DEFEND', 'RETREAT',
]);

export const A = Object.freeze(Object.fromEntries(ACTIONS.map((n, i) => [n, i])));

// FR-GC-28 reason code catalogue.
export const REASONS = Object.freeze({
  NOT_ENOUGH_GOLD: 'NOT_ENOUGH_GOLD',
  NO_FREE_CELL: 'NO_FREE_CELL',
  NO_ROUTE: 'NO_ROUTE',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  BUDGET_USED_UP: 'BUDGET_USED_UP',
  LIMIT_REACHED: 'LIMIT_REACHED',
  NOT_YOUR_PHASE: 'NOT_YOUR_PHASE',
  INVALID_TARGET: 'INVALID_TARGET',
});

/** Deep-merge overrides into a mutable copy of CONFIG. */
export function makeConfig(overrides = {}) {
  const base = JSON.parse(JSON.stringify(CONFIG));
  const merge = (t, s) => {
    for (const k of Object.keys(s)) {
      if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k])) merge(t[k] ??= {}, s[k]);
      else t[k] = s[k];
    }
    return t;
  };
  return merge(base, overrides);
}
