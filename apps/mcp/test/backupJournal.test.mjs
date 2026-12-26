import { test } from 'node:test';
import assert from 'node:assert/strict';
import { durableSqlite } from './durableSqlite.mjs';
import { backupJournal } from '../src/workspaceStore/backupJournal.js';

test('journal retries are idempotent and conflicting mutations fail', () => {
  const { sql } = durableSqlite();
  const journal = backupJournal(sql);
  assert.equal(journal.append('w', 'a', { value: 1 }), 1);
  assert.equal(journal.append('w', 'a', { value: 1 }), 1);
  assert.throws(() => journal.append('w', 'a', { value: 2 }), /conflict/);
  assert.equal(journal.append('w', 'b', { value: 2 }), 2);
  assert.deepEqual(journal.pending('w').map(x => x.sequence), [1, 2]);
});

test('cursor persists, cannot skip entries, and is isolated by workspace', () => {
  const { sql } = durableSqlite();
  const journal = backupJournal(sql);
  journal.append('w', 'a', { value: 1 });
  journal.append('other', 'a', { value: 3 });
  journal.append('w', 'b', { value: 2 });
  assert.throws(() => journal.advance('w', 3), /next/);
  journal.advance('w', 1);
  assert.deepEqual(backupJournal(sql).pending('w').map(x => x.sequence), [3]);
  assert.deepEqual(journal.pending('other').map(x => x.sequence), [2]);
  journal.advance('w', 3);
  assert.deepEqual(journal.pending('w'), []);
});

test('mutation and journal entry roll back together', () => {
  const { sql, transact } = durableSqlite();
  sql.exec('CREATE TABLE data (value TEXT)');
  const journal = backupJournal(sql);
  assert.throws(() => transact(() => {
    sql.exec('INSERT INTO data VALUES (?)', 'value');
    journal.append('w', 'a', { value: 1 });
    throw new Error('abort');
  }), /abort/);
  assert.equal(sql.exec('SELECT * FROM data').toArray().length, 0);
  assert.deepEqual(journal.pending('w'), []);
});

test('replay generations increase durably and fence older holders from advancing', () => {
  const { sql } = durableSqlite();
  const journal = backupJournal(sql);
  journal.append('w', 'a', { value: 1 });
  const first = journal.acquire('w');
  assert.equal(backupJournal(sql).acquire('w'), first + 1);
  assert.equal(journal.current('w'), first + 1);
  assert.throws(() => journal.advance('w', 1, first), /fenced/);
  assert.deepEqual(journal.pending('w').map(x => x.sequence), [1]);
  journal.advance('w', 1, first + 1);
  assert.deepEqual(journal.pending('w'), []);
});
