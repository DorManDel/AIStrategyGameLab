// The 2.5D projection: every cell centre maps back to its cell, at every camera angle and zoom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCamera, turnCamera, stepCamera, layout, project, cellAt, depth } from '../js/ui/iso.js';

test('project then cellAt returns the same cell, four angles, three zooms, two board sizes', () => {
  for (const W of [16, 32]) for (const turns of [0, 1, 2, 3]) for (const zoom of [0.8, 1, 1.6]) {
    const cam = makeCamera(turns); cam.zoom = zoom;
    const L = layout(cam, 700, 700, W, W);
    for (let i = 0; i < W * W; i++) {
      const [sx, sy] = project(L, (i % W) + 0.5, Math.floor(i / W) + 0.5);
      assert.equal(cellAt(L, sx, sy), i, `W ${W}, turn ${turns}, zoom ${zoom}, cell ${i}`);
    }
  }
});

test('a point off the board is not a cell', () => {
  const L = layout(makeCamera(), 700, 700, 16, 16);
  assert.equal(cellAt(L, 2, 2), -1);
});

test('the camera turns 90 degrees and stops there', () => {
  const cam = makeCamera(); turnCamera(cam, 1);
  let n = 0; while (stepCamera(cam, 16) && n < 1000) n++;
  assert.ok(n < 1000);
  assert.ok(Math.abs(cam.angle - (Math.PI / 4 + Math.PI / 2)) < 1e-9);
});

test('depth puts the near corner last: at the default angle the far corner is cell 0', () => {
  const L = layout(makeCamera(), 700, 700, 16, 16);
  assert.ok(depth(L, 0.5, 0.5) < depth(L, 15.5, 15.5));
});
