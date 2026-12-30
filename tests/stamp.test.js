// index.html must carry the current content hashes, or browsers may run old modules after a deploy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stamped } from '../tools/stamp.mjs';

test('index.html is stamped with the current file hashes (run node tools/stamp.mjs)', () => {
  assert.equal(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), stamped());
});
