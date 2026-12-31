// Written by tools/evolve-warlord.mjs: the best Warlord thresholds it found, and its final check on unseen seeds.
export const EVOLVED = {
  "genes": {
    "defendRadius": 12,
    "workersEarly": 4,
    "attackMin": 5,
    "attackLead": 4,
    "lateTurn": 151,
    "lateMin": 4,
    "fieldRange": 7,
    "fieldLead": 0,
    "towerAt": 6,
    "workersLate": 4,
    "lateWorkerSoldiers": 3,
    "retreatRatio": 2
  },
  "generations": 10,
  "population": 16,
  "date": "2026-12-31",
  "check": {
    "evolved": {
      "score": 0.9166666666666666,
      "by": {
        "random-valid": 1,
        "rush": 0.8333333333333334,
        "turtle": 0.9166666666666666,
        "warlord": 1,
        "model": 0.8333333333333334
      }
    },
    "original": {
      "score": 0.7166666666666667,
      "by": {
        "random-valid": 1,
        "rush": 1,
        "turtle": 0.8333333333333334,
        "warlord": 0.75,
        "model": 0
      }
    }
  }
};
