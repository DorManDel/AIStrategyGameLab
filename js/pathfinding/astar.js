// M5 Pathfinding: A* on a 4-connected uniform-cost grid (FR-PF-01..03, DR-06).
//
// Grid contract: { width, height, isBlocked(index) -> boolean }.
// Cells are indexed row by row: index = y * width + x.
// Heuristic: Manhattan distance (admissible and consistent for 4-connected unit cost).
// Deterministic tie-breaking: lowest f, then lowest h, then lowest cell index.
// Neighbour expansion order is fixed: up, left, right, down.

export const NO_ROUTE = Object.freeze({ found: false, path: null, cost: Infinity });

export function manhattan(a, b, width) {
  return Math.abs((a % width) - (b % width)) + Math.abs(Math.floor(a / width) - Math.floor(b / width));
}

export function neighbours(i, width, height) {
  const x = i % width, y = (i - x) / width, out = [];
  if (y > 0) out.push(i - width);
  if (x > 0) out.push(i - 1);
  if (x < width - 1) out.push(i + 1);
  if (y < height - 1) out.push(i + width);
  return out;
}

/** Binary min-heap keyed by (f, h, index). */
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  static less(p, q) { return p.f !== q.f ? p.f < q.f : p.h !== q.h ? p.h < q.h : p.i < q.i; }
  push(n) {
    const a = this.a; a.push(n);
    let k = a.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (!Heap.less(a[k], a[p])) break;
      [a[k], a[p]] = [a[p], a[k]]; k = p;
    }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < a.length && Heap.less(a[l], a[m])) m = l;
        if (r < a.length && Heap.less(a[r], a[m])) m = r;
        if (m === k) break;
        [a[k], a[m]] = [a[m], a[k]]; k = m;
      }
    }
    return top;
  }
}

/**
 * Generator form of A*: yields a snapshot after every expansion so the
 * Pathfinding Lab can step through the search. The final yielded value has done=true.
 * The start cell is always allowed even if blocked (a unit stands on it).
 */
export function* astarSteps(grid, start, goal, opts = {}) {
  const { width, height } = grid;
  const n = width * height;
  const g = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const inOpen = new Uint8Array(n);
  const blocked = i => i !== start && i !== goal && grid.isBlocked(i);
  const goalBlocked = goal !== start && grid.isBlocked(goal) && !opts.allowBlockedGoal;
  const heap = new Heap();
  let expanded = 0;

  if (start === goal) {
    yield { done: true, found: true, path: [start], cost: 0, expanded: 0, closed, inOpen, current: start };
    return;
  }
  if (goalBlocked) {
    yield { done: true, found: false, path: null, cost: Infinity, expanded: 0, closed, inOpen, current: -1 };
    return;
  }

  g[start] = 0;
  const h0 = manhattan(start, goal, width);
  heap.push({ f: h0, h: h0, i: start });
  inOpen[start] = 1;

  while (heap.size) {
    const cur = heap.pop();
    const i = cur.i;
    if (closed[i]) continue;               // stale heap entry
    if (cur.f - cur.h > g[i]) continue;
    closed[i] = 1; inOpen[i] = 0; expanded++;

    if (i === goal) {
      const path = [];
      for (let k = goal; k !== -1; k = parent[k]) path.push(k);
      path.reverse();
      yield { done: true, found: true, path, cost: g[goal], expanded, closed, inOpen, current: i };
      return;
    }
    for (const nb of neighbours(i, width, height)) {
      if (closed[nb] || blocked(nb)) continue;
      const ng = g[i] + 1;
      if (ng < g[nb]) {
        g[nb] = ng; parent[nb] = i;
        const h = manhattan(nb, goal, width);
        heap.push({ f: ng + h, h, i: nb });
        inOpen[nb] = 1;
      }
    }
    if (opts.trace) yield { done: false, expanded, closed, inOpen, current: i, g, parent };
  }
  yield { done: true, found: false, path: null, cost: Infinity, expanded, closed, inOpen, current: -1 };
}

/** Run A* to completion. Returns { found, path, cost, expanded }. */
export function astar(grid, start, goal, opts = {}) {
  let last;
  for (const s of astarSteps(grid, start, goal, { ...opts, trace: false })) last = s;
  return { found: last.found, path: last.path, cost: last.cost, expanded: last.expanded };
}

/**
 * Breadth-first distance field from a set of sources over unblocked cells.
 * On a uniform-cost 4-connected grid these distances equal A* route lengths,
 * so they are used for "nearest" queries (SRS 4.2.1 definitions) over many candidates.
 * Source cells are always included even if blocked.
 */
export function distanceField(grid, sources) {
  const { width, height } = grid;
  const dist = new Int32Array(width * height).fill(-1);
  const q = new Int32Array(width * height);
  let head = 0, tail = 0;
  for (const s of sources) if (dist[s] === -1) { dist[s] = 0; q[tail++] = s; }
  while (head < tail) {
    const i = q[head++];
    for (const nb of neighbours(i, width, height)) {
      if (dist[nb] !== -1 || grid.isBlocked(nb)) continue;
      dist[nb] = dist[i] + 1;
      q[tail++] = nb;
    }
  }
  return dist;
}
