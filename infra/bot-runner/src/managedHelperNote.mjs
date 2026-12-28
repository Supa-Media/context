import { randomUUID } from 'node:crypto';

// Managed-run helper notes contain identifiers only, never assignment bodies or transcripts.
const IDENTIFIER = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/;
const MODEL = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/;
const DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const FAILURE = new Set(['spawn', 'killed-deadline', 'killed-shutdown', 'killed-idle', 'killed-memory', 'killed-stopped', 'signal', 'exit', 'no-result', 'max-turns', 'error', 'empty-report', 'supervisor', 'worktree']);

const quoted = (value) => JSON.stringify(value);
const label = (value, max = 80) => String(value ?? '').replace(/[\r\n\x00-\x1f\x7f]/g, ' ').trim().slice(0, max);

/**
 * The name the bot's coordinator gave the thread (`work thread`), else a label of validated note paths and steps, never
 * an assignment's untrusted free text.
 */
export function managedTask(tasks) {
  const given = typeof tasks?.[0]?.name === 'string' ? label(tasks[0].name) : '';
  if (given) return given;
  const labels = [];
  for (const task of Array.isArray(tasks) ? tasks : []) {
    const note = task?.note;
    if (typeof note !== 'string' || !IDENTIFIER.test(note) || note.includes('..')) continue;
    const step = typeof task.step === 'string' && /^[a-z0-9-]{1,40}$/.test(task.step) ? ` (${task.step})` : '';
    labels.push(note + step);
  }
  return labels.length ? labels.join(', ').slice(0, 1000) : 'Managed work';
}

/** Construct the initial note; callers must validate the bot folder and create it conflict-safely. */
export function managedHelperNote({ bot, name, harness, model, tasks, started, ends, status = 'working', progress = 'Starting' }) {
  if (!DATE.test(started ?? '') || !DATE.test(ends ?? '')) throw new Error('Invalid helper time');
  const via = label(bot);
  const helper = label(name) || 'Helper';
  const task = managedTask(tasks);
  // One sentence its coordinator gave it to be found by, as it gave the name.
  const about = label(tasks?.[0]?.description, 200);
  return ['---', 'kind: helper', `helper: ${quoted(helper)}`, `via: ${quoted(via)}`,
    `task: ${quoted(task)}`, ...(about ? [`description: ${quoted(about)}`] : []), `status: ${status === 'done' || status === 'stopped' ? status : 'working'}`, `progress: ${quoted(label(progress))}`,
    `started: ${started}`, `ends: ${ends}`,
    ...(typeof model === 'string' && MODEL.test(model) ? [`model: ${quoted(model)}`] : []),
    ...(['claude-code', 'codex', 'antigravity'].includes(harness) ? [`harness: ${quoted(harness)}`] : []),
    // The newest message the live hook handed the helper (helperMessages.mjs); only Claude Code helpers have the hook.
    ...(harness === 'claude-code' ? ['seen: none'] : []),
    '---', '', `# ${task}`, '', '## Progress', '', `- [ ] ${label(progress)}`, ''].join('\n');
}

/** Only the fixed outcome reason is suitable for the customer note; stderr and reports stay out. */
export function managedHelperEnd(outcome) {
  if (outcome?.status === 'done') return { status: 'done', progress: 'Finished' };
  return { status: 'stopped', progress: FAILURE.has(outcome?.reason) ? outcome.reason : 'error' };
}

/**
 * How often a running helper's note is saved at most, however fast its steps go by. Every save is a call to the one
 * workspace object everybody reads through; at 20 seconds, note saves rose eightfold the night coordinators went on and
 * reads failed as overloaded (2026-12-23).
 */
export const NOTE_EVERY_MS = 60_000;

/** How long a refused end waits before each new try: a busy workspace says to try again in a few seconds. */
export const END_RETRY_MS = [5_000, 20_000];
/**
 * A thread's note is first saved this long after it starts, so one that ends sooner is one save, at its end. Most of a
 * busy night's saves were a note at each thread's start and one or two at its end, for threads of a minute or two.
 */
export const NOTE_AFTER_MS = 60_000;
/** Notes started within this long of the first one due are saved with it, in one call (`save_many`). */
export const NOTE_BATCH_MS = 15_000;

/** The lines of the note a report changes: its status, its one progress line, and its Progress list. */
export function progressLines({ steps, state }) {
  const current = steps.find((step) => step.state === 'doing')?.text ?? steps.at(-1)?.text ?? 'Starting';
  return {
    status: state,
    progress: quoted(label(current)),
    list: steps.length ? steps.map((step) => `- [${step.state === 'done' ? 'x' : ' '}] ${label(step.text)}`).join('\n') : '- [ ] Starting',
  };
}

/** `bots/<owner>/<bot>/about.md` → `bots/<owner>/<bot>/helpers/`; null for any card path that is not a clean note path. */
export function helperFolder(cardPath) {
  if (typeof cardPath !== 'string' || !IDENTIFIER.test(cardPath) || cardPath.includes('..') || !cardPath.includes('/')) return null;
  return cardPath.slice(0, cardPath.lastIndexOf('/') + 1) + 'helpers/';
}

/**
 * Writes one note per helper through the run's Context grant (the outbound intercept adds the token). Every call is
 * best effort: a failed write never stops or fails a helper.
 *
 * A note is kept here, with every change made to it, until it is first saved: `NOTE_AFTER_MS` after its thread
 * started, together with the others started around then, or at the thread's end, whichever is first. What is saved is
 * the same text either way.
 */
export function helperNotes({ url, folder, bot, harness = 'claude-code', request = fetch, now = () => new Date(), later = setTimeout, runEndsMs }) {
  if (!url || !folder) return null;
  const call = async (args, tool = 'write') => {
    const response = await request(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: 'Bearer placeholder-injected', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    });
    if (!response.ok) throw new Error('write failed');
    const body = await response.text();
    const data = body.startsWith('data:') ? body.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n') : body;
    const result = JSON.parse(data);
    if (result.error || result.result?.isError) throw new Error(tool + ' failed');
    return (Array.isArray(result.result?.content) ? result.result.content : []).map((part) => part?.text ?? '').join('\n');
  };
  // Notes not saved yet, oldest first, and the one timer that saves the next ones due.
  const unsaved = [];
  let batchTimer = null;
  const arm = () => {
    if (batchTimer !== null || unsaved.length === 0) return;
    batchTimer = later(() => { batchTimer = null; void saveDue(); }, Math.max(0, unsaved[0].at + NOTE_AFTER_MS - now().getTime()));
    batchTimer?.unref?.();
  };
  const saveDue = async () => {
    const through = now().getTime() - NOTE_AFTER_MS + NOTE_BATCH_MS;
    const due = unsaved.filter((each) => each.at <= through);
    for (const each of due) unsaved.splice(unsaved.indexOf(each), 1);
    arm();
    const notes = due.map((each) => each.take()).filter((note) => note !== null);
    const saved = new Set();
    try {
      if (notes.length === 1) {
        await call(notes[0]);
        saved.add(notes[0].path);
      } else if (notes.length > 1) {
        // One line an entry (`tools/v2/saveMany.js`): a note it could not save is saved whole at its thread's end.
        for (const line of (await call({ action: 'save_many', args: { notes } })).split('\n')) {
          if (!line.startsWith('outcome: ')) continue;
          try {
            const said = JSON.parse(line.slice(9));
            if (said.applied === true && typeof said.path === 'string') saved.add(said.path);
          } catch { /* not an entry's line */ }
        }
      }
    } catch { /* none saved: each is saved whole at its thread's end */ }
    for (const each of due) each.done(saved);
  };
  return {
    async start({ group, model, tasks }) {
      const at = now();
      const ends = new Date(Number.isSafeInteger(runEndsMs) && runEndsMs > at.getTime() ? runEndsMs : at.getTime() + 2 * 3600_000).toISOString();
      const started = at.toISOString();
      const path = `${folder}${started.slice(0, 10)}-run-${String(group).replace(/\D/g, '').slice(0, 6)}-${started.slice(11, 19).replace(/:/g, '')}-${randomUUID()}.md`;
      const name = { 'claude-code': 'Claude', codex: 'Codex', antigravity: 'Antigravity' }[harness] ?? 'Helper';
      let content;
      try { content = managedHelperNote({ bot, name, harness, model, tasks, started, ends }); } catch { return null; }
      let shown = progressLines({ steps: [], state: 'working' }), pending = null, saving = null, timer = null, savedAt = at.getTime();
      // `saved`: the note is in Context and changes go there as edits. Until then they are made to `content` here.
      // `first`: the note's first save is on its way, so nothing else is sent until it answers.
      let saved = false, ended = false, first = null, release = () => {};
      const edit = async (edits) => {
        if (saved) return call({ path, args: { edits } });
        for (const { old, new: next } of edits) content = content.replace(old, () => next);
      };
      const progressEdits = (next) => [['status: ', 'status'], ['progress: ', 'progress'], ['', 'list']]
        .filter(([, key]) => next[key] !== shown[key]).map(([before, key]) => ({ old: before + shown[key], new: before + next[key] }));
      const save = async () => {
        if (pending === null) return;
        const next = progressLines(pending);
        pending = null;
        const edits = progressEdits(next);
        if (edits.length === 0) return;
        if (saved) savedAt = now().getTime();
        try {
          await edit(edits);
          shown = next;
        } catch { /* the next report is saved over what the note still shows */ }
      };
      // The newest report waits out the rest of the minute, so a thread that goes quiet after it still shows it.
      const saveWhenDue = () => {
        if (saving !== null || pending === null || first !== null) return;
        const wait = saved ? savedAt + NOTE_EVERY_MS - now().getTime() : 0;
        if (wait <= 0) saving = save().finally(() => { saving = null; saveWhenDue(); });
        else if (timer === null) {
          timer = later(() => { timer = null; saveWhenDue(); }, wait);
          timer?.unref?.();
        }
      };
      const entry = {
        at: at.getTime(),
        /** The note as it stands, for its first save; null when its thread ended meanwhile. */
        take() {
          if (ended) return null;
          first = new Promise((resolve) => { release = resolve; });
          return { path, content };
        },
        done(paths) {
          if (first === null) return;
          if (paths.has(path)) { saved = true; savedAt = now().getTime(); }
          first = null;
          release();
          saveWhenDue();
        },
      };
      unsaved.push(entry);
      arm();
      return {
        path,
        started,
        live: harness === 'claude-code',
        /** Shows the helper's checklist and status (`threadSteps.mjs`); at most one save each NOTE_EVERY_MS. */
        update(said) {
          pending = said;
          saveWhenDue();
        },
        async finish(outcome) {
          ended = true;
          if (unsaved.includes(entry)) unsaved.splice(unsaved.indexOf(entry), 1);
          clearTimeout(timer);
          await first;
          await saving;
          const end = managedHelperEnd(outcome);
          const line = `status: ${end.status}\nended: ${now().toISOString()}\noutcome: ${quoted(end.progress)}`;
          // The last checklist and the end go in one save.
          const last = pending === null ? shown : progressLines(pending);
          pending = null;
          const edits = [...progressEdits({ ...last, status: shown.status }), { old: `status: ${shown.status}`, new: line }];
          // Never saved: the whole note, as it ends.
          if (!saved) await edit(edits);
          // A busy workspace refuses a save (seen live 2026-12-24), and a note never ended shows its
          // helper working until the run's time is up. So a refused end is tried again.
          for (const wait of [0, ...END_RETRY_MS]) {
            if (wait > 0) await new Promise((resolve) => { later(resolve, wait); });
            try {
              await call(saved ? { path, args: { edits } } : { path, content });
              return;
            } catch {
              if (!saved) continue;
              // A helper may have edited its own note ("status: Done"), so the line isn't the one written here: end the
              // line that is there now.
              try {
                const note = await call({ id: path }, 'fetch');
                if (/^ended: /m.test(note)) return;
                const there = /^status: .*$/m.exec(note)?.[0];
                if (!there) return;
                await call({ path, args: { edits: [{ old: `\n${there}\n`, new: `\n${line}\n` }] } });
                return;
              } catch { /* tried again, then the note keeps its status until its ends: time */ }
            }
          }
        },
      };
    },
  };
}
