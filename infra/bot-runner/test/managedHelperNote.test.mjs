import test from 'node:test';
import assert from 'node:assert/strict';
import { managedHelperNote, managedHelperEnd, managedTask } from '../src/managedHelperNote.mjs';

test('managed note includes only task identifiers and safe model', () => {
  const tasks = [{ note: 'projects/example/about.md', step: 'code', text: 'private assignment body' },
    { note: '../private\nsecret', step: 'qa', text: 'secret' }];
  const note = managedHelperNote({ bot: 'Example Bot', name: 'Claude', model: 'claude-model', tasks,
    started: '2026-12-22T20:00:00.000Z', ends: '2026-12-22T22:00:00.000Z' });
  assert.match(note, /projects\/example\/about\.md \(code\)/);
  assert.match(note, /model: "claude-model"/);
  assert.match(note, /- \[ \] Starting/);
  assert.doesNotMatch(note, /private assignment body|secret|\.\.\//);
  assert.equal(managedTask([{ note: 'x\nsecret' }]), 'Managed work');
});

test('outcome retains only a fixed reason, never a report or stderr', () => {
  assert.deepEqual(managedHelperEnd({ status: 'done', report: 'secret' }), { status: 'done', progress: 'Finished' });
  assert.deepEqual(managedHelperEnd({ status: 'failed', reason: 'exit', stderr: 'secret' }), { status: 'stopped', progress: 'exit' });
  assert.deepEqual(managedHelperEnd({ status: 'failed', reason: 'secret' }), { status: 'stopped', progress: 'error' });
});

import { helperFolder, helperNotes } from '../src/managedHelperNote.mjs';

test('helper folder sits beside the card and rejects odd paths', () => {
  assert.equal(helperFolder('bots/owner/example-bot/about.md'), 'bots/owner/example-bot/helpers/');
  assert.equal(helperFolder('../x/about.md'), null);
  assert.equal(helperFolder(''), null);
});

test('managed notes identify the harness that actually runs the helper', async () => {
  for (const [harness, name] of [['claude-code', 'Claude'], ['codex', 'Codex'], ['antigravity', 'Antigravity']]) {
    let content;
    const request = async (_url, init) => {
      content = JSON.parse(init.body).params.arguments.content;
      return { ok: true, text: async () => JSON.stringify({ result: {} }) };
    };
    const notes = helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', harness, request });
    await notes.start({ group: 1, tasks: [] });
    assert.match(content, new RegExp(`helper: "${name}"`));
    assert.match(content, new RegExp(`harness: "${harness}"`));
  }
});

test('notes are written at start and rewritten at finish, and write failures never throw', async () => {
  const sent = [];
  const request = async (_u, init) => { sent.push(JSON.parse(init.body).params.arguments); return { ok: true, text: async () => JSON.stringify({ result: {} }) }; };
  const notes = helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', request, now: () => new Date('2026-12-23T10:00:00.000Z') });
  const note = await notes.start({ group: 4, model: 'm', tasks: [{ note: 'projects/p/about.md', text: 'secret' }] });
  await note.finish({ status: 'failed', reason: 'exit', stderr: 'secret' });
  assert.equal(sent.length, 2);
  assert.equal(sent[0].path, sent[1].path);
  assert.match(sent[0].content, /status: working/);
  assert.deepEqual(sent[1].args.edits, [
    { old: 'status: working', new: 'status: stopped\nended: 2026-12-23T10:00:00.000Z\noutcome: "exit"' },
  ]);
  assert.doesNotMatch(JSON.stringify(sent[1]), /secret/);
  const down = helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', request: async () => { throw new Error('down'); } });
  assert.equal(await down.start({ group: 1, tasks: [] }), null);
  const refused = helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', request: async () => ({ ok: true, text: async () => JSON.stringify({ result: { isError: true } }) }) });
  assert.equal(await refused.start({ group: 1, tasks: [] }), null);
});

test('only a Claude Code helper note is live and carries a seen line', async () => {
  for (const [harness, live] of [['claude-code', true], ['codex', false], ['antigravity', false]]) {
    let content;
    const request = async (_url, init) => { content = JSON.parse(init.body).params.arguments.content; return { ok: true, text: async () => '{"result":{}}' }; };
    const note = await helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', harness, request }).start({ group: 1, tasks: [] });
    assert.equal(note.live, live);
    assert.match(note.started, /^\d{4}-\d\d-\d\dT/);
    assert.equal(/^seen: none$/m.test(content), live);
  }
});
