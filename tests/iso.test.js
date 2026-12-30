// The 2.5D projection: every cell centre maps back to its cell, at every camera angle and zoom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCamera, turnCamera, stepCamera, setCamera, rotateCamera, toggleTopView, layout, project, unproject, cellAt, depth } from '../js/ui/iso.js';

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

test('after a free turn, the 90-degree button first snaps to the nearest diagonal view', () => {
  const cam = makeCamera(); stepCamera(cam, 0); rotateCamera(cam, 0.3);
  turnCamera(cam, 1);
  assert.ok(Math.abs(cam.target.angle - Math.PI / 4) < 1e-9);
  turnCamera(cam, 1);
  assert.ok(Math.abs(cam.target.angle - 3 * Math.PI / 4) < 1e-9);
});

test('cells round-trip with the view panned, turned freely, zoomed in and from straight above', () => {
  const W = 16;
  for (const top of [false, true]) for (const angle of [0.1, 1.0, 2.7, -0.6]) {
    const cam = makeCamera(); stepCamera(cam, 0, W, W);
    if (top) { toggleTopView(cam); while (stepCamera(cam, 16, W, W)); }
    setCamera(cam, { angle, zoom: 2.5, u: 4.3, v: 11.8 });
    const L = layout(cam, 640, 640, W, W);
    let seen = 0;
    for (let i = 0; i < W * W; i++) {
      const [sx, sy] = project(L, (i % W) + 0.5, Math.floor(i / W) + 0.5);
      if (sx < 0 || sy < 0 || sx > 640 || sy > 640) continue;          // off screen when zoomed in
      seen++;
      assert.equal(cellAt(L, sx, sy), i, `top ${top}, angle ${angle}, cell ${i}`);
    }
    assert.ok(seen > 10);
    const [u, v] = unproject(L, 320, L.cy);
    assert.ok(Math.abs(u - 4.3) < 1e-9 && Math.abs(v - 11.8) < 1e-9, 'the camera centre is at the screen centre');
  }
});

test('depth puts the near corner last: at the default angle the far corner is cell 0', () => {
  const L = layout(makeCamera(), 700, 700, 16, 16);
  assert.ok(depth(L, 0.5, 0.5) < depth(L, 15.5, 15.5));
  assert.equal(L.u0, 8);
});
