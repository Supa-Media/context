import { test } from 'node:test';
import assert from 'node:assert/strict';
import { positionCandidates } from '../src/workspaceStore/commentPositionCandidates.js';

const positions = [
  { id: 'pos-3', name: 'Product lead', path: 'organization/positions/product/about.md' },
  { id: 'pos-4', name: 'Product lead', path: 'organization/positions/other/about.md' },
  { id: 'pos-5', name: 'Private', path: 'organization/positions/private/about.md' },
];

test('picker is off by default and does not inspect positions', () => {
  assert.deepEqual(positionCandidates({ positions, canRead: () => { throw Error('unexpected read'); } }), []);
});

test('picker preserves stable IDs and hides positions without read access', () => {
  const rows = positionCandidates({ enabled: true, positions, canRead: path => !path.includes('/private/') });
  assert.deepEqual(rows, [
    { id: 'pos-3', name: 'Product lead', label: '@Product lead (Position)' },
    { id: 'pos-4', name: 'Product lead', label: '@Product lead (Position)' },
  ]);
});

test('picker fails closed on unknown access and invalid records', () => {
  assert.deepEqual(positionCandidates({ enabled: true, positions: [...positions, { id: 'role:fake', name: 'Bad', path: 'x' }], canRead: () => null }), []);
  assert.deepEqual(positionCandidates({ enabled: true, positions, canRead: () => { throw Error('failed'); } }), []);
});
