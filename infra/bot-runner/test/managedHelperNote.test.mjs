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
  assert.deepEqual(managedHelperEnd({ status: 'failed', reason: 'worktree' }), { status: 'stopped', progress: 'worktree' });
});

import { helperFolder, helperNotes } from '../src/managedHelperNote.mjs';

test('helper folder sits beside the card and rejects odd paths', () => {
  assert.equal(helperFolder('bots/owner/example-bot/about.md'), 'bots/owner/example-bot/helpers/');
  assert.equal(helperFolder('../x/about.md'), null);
  assert.equal(helperFolder(''), null);
});

import { NOTE_AFTER_MS, NOTE_BATCH_MS } from '../src/managedHelperNote.mjs';

const START = Date.parse('2026-12-23T10:00:00.000Z');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/**
 * A stand-in for the gateway: notes by path, every call kept in `sent`, edits applied as the gateway applies them
 * (each `old` there exactly once, or nothing is saved), and the clock and timers in the test's hands.
 */
function world({ harness, refuse = () => false } = {}) {
  const made = { at: START, sent: [], timers: [], notes: new Map() };
  const answer = (result) => ({ ok: true, text: async () => JSON.stringify({ result }) });
  const refused = answer({ isError: true, content: [{ type: 'text', text: 'this workspace is busy right now' }] });
  const saveOne = ({ path, content, args }) => {
    if (typeof content === 'string') { made.notes.set(path, content); return true; }
    let next = made.notes.get(path);
    if (next === undefined) return false;
    for (const edit of args.edits) {
      if (next.split(edit.old).length !== 2) return false;
      next = next.replace(edit.old, () => edit.new);
    }
    made.notes.set(path, next);
    return true;
  };
  const request = async (_url, init) => {
    const { name, arguments: args } = JSON.parse(init.body).params;
    made.sent.push({ name, ...args });
    if (refuse(args, name)) return refused;
    if (name === 'fetch') return made.notes.has(args.id) ? answer({ content: [{ type: 'text', text: `etag: "e"\npath: ${args.id}\n\n${made.notes.get(args.id)}` }] }) : refused;
    if (args.action === 'save_many') {
      const lines = args.args.notes.map((note) => `outcome: ${JSON.stringify({ applied: !made.refuseNote?.(note) && saveOne(note), path: note.path })}`);
      return answer({ content: [{ type: 'text', text: `some of ${lines.length} notes saved\n${lines.join('\n')}` }] });
    }
    return saveOne(args) ? answer({}) : answer({ isError: true });
  };
  const later = (run, ms) => { made.timers.push({ run, ms, at: made.at }); return made.timers.length; };
  made.notesFor = (extra = {}) => helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', harness, request, later, now: () => new Date(made.at), ...extra });
  /** Moves the clock on and runs each timer that came due, once. */
  made.pass = async (ms) => {
    made.at += ms;
    for (const timer of made.timers) if (!timer.ran && timer.at + timer.ms <= made.at) { timer.ran = true; timer.run(); }
    await settle();
  };
  return made;
}

test('managed notes identify the harness that actually runs the helper', async () => {
  for (const [harness, name] of [['claude-code', 'Claude'], ['codex', 'Codex'], ['antigravity', 'Antigravity']]) {
    const made = world({ harness });
    const note = await made.notesFor().start({ group: 1, tasks: [] });
    await note.finish({ status: 'done' });
    const content = made.notes.get(note.path);
    assert.match(content, new RegExp(`helper: "${name}"`));
    assert.match(content, new RegExp(`harness: "${harness}"`));
  }
});

test('a thread that ends inside its first minute is one save, the whole note as it ended, and write failures never throw', async () => {
  const made = world();
  const note = await made.notesFor().start({ group: 4, model: 'm', tasks: [{ note: 'projects/p/about.md', text: 'secret' }] });
  assert.match(note.path, /^bots\/a\/b\/helpers\/2026-12-23-run-4-100000-[0-9a-f-]{36}\.md$/);
  await made.pass(30_000);
  note.update({ steps: [{ text: 'Read the brief', state: 'done' }, { text: 'Write the fix', state: 'doing' }], state: 'waiting' });
  await made.pass(20_000);
  assert.equal(made.sent.length, 0, 'nothing is saved while the thread is under a minute old');
  await note.finish({ status: 'failed', reason: 'exit', stderr: 'secret' });
  assert.equal(made.sent.length, 1);
  assert.equal(made.sent[0].path, note.path);
  // The same text a note made at the start and edited since would hold.
  const whole = world();
  const before = managedHelperNote({ bot: 'b', name: 'Claude', harness: 'claude-code', model: 'm', tasks: [{ note: 'projects/p/about.md' }], started: '2026-12-23T10:00:00.000Z', ends: '2026-12-23T12:00:00.000Z' });
  assert.equal(made.sent[0].content, before
    .replace('status: working', 'status: stopped\nended: 2026-12-23T10:00:50.000Z\noutcome: "exit"')
    .replace('progress: "Starting"', 'progress: "Write the fix"')
    .replace('- [ ] Starting', '- [x] Read the brief\n- [ ] Write the fix'));
  assert.doesNotMatch(JSON.stringify(made.sent), /secret/);
  await made.pass(120_000);
  assert.equal(made.sent.length, 1, 'and nothing after its end');
  assert.equal(whole.sent.length, 0);
  const down = helperNotes({ url: 'http://x', folder: 'bots/a/b/helpers/', bot: 'b', later: (run) => { queueMicrotask(run); }, request: async () => { throw new Error('down'); } });
  const lost = await down.start({ group: 1, tasks: [] });
  lost.update({ steps: [], state: 'working' });
  await lost.finish({ status: 'done' });
});

test('threads started together get their notes in one save a minute on, and one that ended by then is left out', async () => {
  const made = world();
  const notes = made.notesFor();
  const started = [];
  for (let group = 1; group <= 4; group++) { started.push(await notes.start({ group, tasks: [] })); made.at += 1_000; }
  made.at += NOTE_BATCH_MS;
  const late = await notes.start({ group: 5, tasks: [] });
  await made.pass(5_000);
  await started[3].finish({ status: 'done' });
  assert.equal(made.sent.length, 1, 'the short one saved itself, once');
  started[0].update({ steps: [{ text: 'First step', state: 'doing' }], state: 'working' });
  await made.pass(NOTE_AFTER_MS - 24_000);
  assert.equal(made.sent.length, 2);
  assert.equal(made.sent[1].action, 'save_many');
  assert.deepEqual(made.sent[1].args.notes.map((note) => note.path), started.slice(0, 3).map((note) => note.path));
  assert.match(made.sent[1].args.notes[0].content, /- \[ \] First step/);
  assert.match(made.sent[1].args.notes[1].content, /^status: working$/m);
  // The one started later is saved on its own minute, as an ordinary save.
  await made.pass(NOTE_AFTER_MS);
  assert.equal(made.sent.length, 3);
  assert.equal(made.sent[2].path, late.path);
  assert.equal(typeof made.sent[2].content, 'string');
  // From here each is edited where it is.
  await started[1].finish({ status: 'done' });
  assert.deepEqual(made.sent[3].args.edits, [{ old: 'status: working', new: `status: done\nended: ${new Date(made.at).toISOString()}\noutcome: "Finished"` }]);
  assert.match(made.notes.get(started[1].path), /^status: done$/m);
});

test('a note the one save left out is saved whole when its thread ends, and a report made meanwhile is not lost', async () => {
  const made = world();
  const notes = made.notesFor();
  const kept = await notes.start({ group: 1, tasks: [] });
  const dropped = await notes.start({ group: 2, tasks: [] });
  made.refuseNote = (note) => note.path === dropped.path;
  await made.pass(NOTE_AFTER_MS);
  assert.equal(made.notes.has(kept.path), true);
  assert.equal(made.notes.has(dropped.path), false);
  dropped.update({ steps: [{ text: 'Still going', state: 'doing' }], state: 'working' });
  await made.pass(1_000);
  await dropped.finish({ status: 'done' });
  assert.match(made.notes.get(dropped.path), /^status: done\nended: /m);
  assert.match(made.notes.get(dropped.path), /- \[ \] Still going/);
  // A whole save refused: every note in it is saved at its own end.
  const busy = world({ refuse: (args) => args.action === 'save_many' });
  const both = [await busy.notesFor().start({ group: 1, tasks: [] })];
  await busy.pass(NOTE_AFTER_MS);
  await both[0].finish({ status: 'done' });
  assert.match(busy.notes.get(both[0].path), /^status: done$/m);
});

test('only a Claude Code helper note is live and carries a seen line', async () => {
  for (const [harness, live] of [['claude-code', true], ['codex', false], ['antigravity', false]]) {
    const made = world({ harness });
    const note = await made.notesFor().start({ group: 1, tasks: [] });
    assert.equal(note.live, live);
    assert.match(note.started, /^\d{4}-\d\d-\d\dT/);
    await made.pass(NOTE_AFTER_MS);
    assert.equal(/^seen: none$/m.test(made.notes.get(note.path)), live);
  }
});

test('a helper\'s checklist and status are saved to its note, at most once a minute, and the end replaces either status', async () => {
  const made = world();
  const note = await made.notesFor().start({ group: 1, tasks: [] });
  const steps = [{ text: 'Read the brief', state: 'done' }, { text: 'Write the fix', state: 'doing' }];
  note.update({ steps, state: 'working' });
  await made.pass(NOTE_AFTER_MS);
  assert.equal(made.sent.length, 1, 'the note, with the report made before it was saved');
  assert.match(made.notes.get(note.path), /## Progress\n\n- \[x\] Read the brief\n- \[ \] Write the fix\n/);
  note.update({ steps, state: 'waiting' });
  await made.pass(59_000);
  assert.equal(made.sent.length, 1, 'still inside the minute');
  await made.pass(1_000);
  assert.equal(made.sent.length, 2);
  assert.match(made.notes.get(note.path), /^status: waiting$/m);
  assert.match(made.notes.get(note.path), /^progress: "Write the fix"$/m);
  await made.pass(30_000);
  note.update({ steps, state: 'waiting' });
  await made.pass(1_000);
  assert.equal(made.sent.length, 2, 'nothing changed, nothing saved');
  note.update({ steps: steps.map((step) => ({ ...step, state: 'done' })), state: 'waiting' });
  await note.finish({ status: 'done' });
  assert.equal(made.sent.length, 3, 'the last list and the end, in one save');
  const content = made.notes.get(note.path);
  assert.match(content, /- \[x\] Write the fix/);
  assert.match(content, /^status: done$/m);
  assert.doesNotMatch(content, /status: waiting/);
});

test('a thread that goes quiet after a report still shows it once the minute is up, and nothing is saved after its end', async () => {
  const made = world();
  const note = await made.notesFor().start({ group: 1, tasks: [] });
  await made.pass(NOTE_AFTER_MS);
  await made.pass(10_000);
  note.update({ steps: [{ text: 'First', state: 'doing' }], state: 'working' });
  note.update({ steps: [{ text: 'Second', state: 'doing' }], state: 'waiting' });
  assert.deepEqual(made.timers.filter((timer) => !timer.ran).map(({ ms }) => ms), [50_000], 'one wait, for the rest of the minute');
  await made.pass(50_000);
  assert.equal(made.sent.length, 2);
  assert.match(JSON.stringify(made.sent[1]), /status: waiting.*Second/);
  assert.doesNotMatch(JSON.stringify(made.sent[1]), /First/);
  note.update({ steps: [{ text: 'Third', state: 'done' }], state: 'working' });
  await note.finish({ status: 'done' });
  assert.equal(made.sent.length, 3);
  assert.match(JSON.stringify(made.sent[2]), /Third/);
  await made.pass(120_000);
  assert.equal(made.sent.length, 3);
});

test('a note its helper edited by hand still ends, and only its status line changes', async () => {
  const made = world();
  const note = await made.notesFor().start({ group: 1, tasks: [] });
  await made.pass(NOTE_AFTER_MS);
  made.notes.set(note.path, made.notes.get(note.path).replace('status: working', 'status: Done') + '\nI set status: Done myself.\n');
  await note.finish({ status: 'done' });
  assert.match(made.notes.get(note.path), /^status: done\nended: 2026-12-23T10:01:00\.000Z\noutcome: "Finished"$/m);
  assert.match(made.notes.get(note.path), /I set status: Done myself\./);
});

test('an end a busy workspace refuses is tried again, and gives up after the last wait', async () => {
  for (const early of [false, true]) {
    for (const [refusals, ends] of [[2, true], [Infinity, false]]) {
      let refused = 0, busy = false;
      const made = world({ refuse: () => busy && refused++ < refusals });
      const note = await made.notesFor().start({ group: 1, tasks: [] });
      if (!early) await made.pass(NOTE_AFTER_MS);
      busy = true;
      const ending = note.finish({ status: 'done' });
      for (let turn = 0; turn < 3; turn++) await made.pass(20_000);
      await ending;
      assert.equal(/^status: done\nended: /m.test(made.notes.get(note.path) ?? ''), ends, `${early ? 'never saved' : 'saved'}, ${refusals} refusals`);
      assert.deepEqual(made.timers.filter((timer) => timer.ms === 5_000 || timer.ms === 20_000).map(({ ms }) => ms), ends && !early ? [5_000] : [5_000, 20_000]);
      // A saved note's refused end spends a try on reading it; a note never saved is simply sent again.
    }
  }
});
