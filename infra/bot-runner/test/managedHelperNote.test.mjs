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
  assert.equal(managedTask([{ kind: 'task', name: 'Fix card\nlookup', brief: 'secret' }]), 'Fix card lookup');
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

test('a helper\'s checklist and status are saved to its note, at most once a minute, and the end replaces either status', async () => {
  let content = '', at = Date.parse('2026-12-23T10:00:00.000Z'), writes = 0;
  // Applies edits as the gateway does: each `old` must be there, or nothing is saved.
  const request = async (_url, init) => {
    const args = JSON.parse(init.body).params.arguments;
    writes++;
    if (args.content) content = args.content;
    else {
      let next = content;
      for (const edit of args.args.edits) {
        if (!next.includes(edit.old)) return { ok: true, text: async () => '{"result":{"isError":true}}' };
        next = next.replace(edit.old, () => edit.new);
      }
      content = next;
    }
    return { ok: true, text: async () => '{"result":{}}' };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const note = await helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', request, now: () => new Date(at) }).start({ group: 1, tasks: [] });
  const steps = [{ text: 'Read the brief', state: 'done' }, { text: 'Write the fix', state: 'doing' }];
  note.update({ steps, state: 'working' });
  await settle();
  assert.equal(writes, 1, 'too soon after the note was made');
  at += 59_000;
  note.update({ steps, state: 'working' });
  await settle();
  assert.equal(writes, 1, 'still inside the minute');
  at += 1_000;
  note.update({ steps, state: 'waiting' });
  await settle();
  assert.match(content, /^status: waiting$/m);
  assert.match(content, /^progress: "Write the fix"$/m);
  assert.match(content, /## Progress\n\n- \[x\] Read the brief\n- \[ \] Write the fix\n/);
  at += 60_000;
  note.update({ steps, state: 'waiting' });
  await settle();
  assert.equal(writes, 2, 'nothing changed, nothing saved');
  note.update({ steps: steps.map((step) => ({ ...step, state: 'done' })), state: 'waiting' });
  await note.finish({ status: 'done' });
  assert.match(content, /- \[x\] Write the fix/);
  assert.match(content, /^status: done$/m);
  assert.doesNotMatch(content, /status: waiting/);
});

test('a thread that goes quiet after a report still shows it once the minute is up, and nothing is saved after its end', async () => {
  let at = Date.parse('2026-12-23T10:00:00.000Z');
  const saves = [], timers = [];
  const request = async (_url, init) => { saves.push(JSON.parse(init.body).params.arguments); return { ok: true, text: async () => '{"result":{}}' }; };
  const later = (run, ms) => { timers.push({ run, ms }); return timers.length; };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const note = await helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', request, now: () => new Date(at), later }).start({ group: 1, tasks: [] });
  at += 10_000;
  note.update({ steps: [{ text: 'First', state: 'doing' }], state: 'working' });
  note.update({ steps: [{ text: 'Second', state: 'doing' }], state: 'waiting' });
  assert.deepEqual(timers.map(({ ms }) => ms), [50_000], 'one wait, for the rest of the minute');
  at += 50_000;
  timers[0].run();
  await settle();
  assert.equal(saves.length, 2);
  assert.match(JSON.stringify(saves[1]), /status: waiting.*Second/);
  assert.doesNotMatch(JSON.stringify(saves[1]), /First/);
  note.update({ steps: [{ text: 'Third', state: 'done' }], state: 'working' });
  await note.finish({ status: 'done' });
  assert.equal(saves.length, 4, 'the last list, then the end');
  assert.match(JSON.stringify(saves[2]), /Third/);
  at += 60_000;
  timers[1].run();
  await settle();
  assert.equal(saves.length, 4);
});

test('a note its helper edited by hand still ends, and only its status line changes', async () => {
  let content = '';
  const answer = (result) => ({ ok: true, text: async () => JSON.stringify({ result }) });
  const request = async (_url, init) => {
    const { name, arguments: args } = JSON.parse(init.body).params;
    if (name === 'fetch') return answer({ content: [{ type: 'text', text: `etag: "e"\npath: ${args.id}\n\n${content}` }] });
    if (args.content) { content = args.content; return answer({}); }
    for (const edit of args.args.edits) {
      // As the gateway: the old text must be there exactly once.
      if (content.split(edit.old).length !== 2) return answer({ isError: true });
      content = content.replace(edit.old, () => edit.new);
    }
    return answer({});
  };
  const note = await helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', request, now: () => new Date('2026-12-23T10:00:00.000Z') }).start({ group: 1, tasks: [] });
  content = content.replace('status: working', 'status: Done') + '\nI set status: Done myself.\n';
  await note.finish({ status: 'done' });
  assert.match(content, /^status: done\nended: 2026-12-23T10:00:00\.000Z\noutcome: "Finished"$/m);
  assert.match(content, /I set status: Done myself\./);
});

test('an end a busy workspace refuses is tried again, and gives up after the last wait', async () => {
  for (const [refusals, ends] of [[2, true], [Infinity, false]]) {
    let content = '', refused = 0;
    const waits = [];
    const request = async (_url, init) => {
      const { name, arguments: args } = JSON.parse(init.body).params;
      const answer = (result) => ({ ok: true, text: async () => JSON.stringify({ result }) });
      if (args.content) { content = args.content; return answer({}); }
      if (refused < refusals) { refused++; return answer({ isError: true, content: [{ type: 'text', text: 'this workspace is busy right now' }] }); }
      if (name === 'fetch') return answer({ content: [{ type: 'text', text: content }] });
      for (const edit of args.args.edits) content = content.replace(edit.old, () => edit.new);
      return answer({});
    };
    const later = (run, ms) => { waits.push(ms); queueMicrotask(run); };
    const note = await helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', request, later }).start({ group: 1, tasks: [] });
    await note.finish({ status: 'done' });
    assert.equal(/^status: done\nended: /m.test(content), ends);
    assert.deepEqual(waits, ends ? [5_000] : [5_000, 20_000]);
  }
});
