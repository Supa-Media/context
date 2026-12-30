import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compare } from './load-speed-compare.mjs';

const baseline = Object.fromEntries(['project', 'bot', 'note'].map(page => [page,
  Object.fromEntries(['phone', 'desktop'].map(device => [device, { firstContentMs: 100, arrivalGapMs: 200 }]))
]));
test('unchanged measurements pass and a delayed arrival fails', () => {
  assert.deepEqual(compare(baseline, baseline), []);
  const delayed = structuredClone(baseline);
  delayed.project.phone.arrivalGapMs = 221;
  assert.match(compare(baseline, delayed)[0], /project\/phone\/arrivalGapMs/);
});
test('missing pages, devices or invalid measurements cannot pass', () => {
  assert.equal(compare({}, {}).length, 12);
  const missing = structuredClone(baseline);
  delete missing.bot.desktop;
  assert.equal(compare(baseline, missing).length, 2);
  missing.bot.desktop = { firstContentMs: -1, arrivalGapMs: 200 };
  assert.equal(compare(baseline, missing).length, 1);
});
