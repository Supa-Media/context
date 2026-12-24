import { randomUUID } from 'node:crypto';

// Managed-run helper notes contain identifiers only, never assignment bodies or transcripts.
const IDENTIFIER = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/;
const MODEL = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const FAILURE = new Set(['spawn', 'killed-deadline', 'killed-shutdown', 'killed-idle', 'killed-memory', 'killed-stopped', 'signal', 'exit', 'no-result', 'max-turns', 'error', 'empty-report', 'supervisor']);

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
  return {
    async start({ group, model, tasks }) {
      const at = now();
      const ends = new Date(Number.isSafeInteger(runEndsMs) && runEndsMs > at.getTime() ? runEndsMs : at.getTime() + 2 * 3600_000).toISOString();
      const started = at.toISOString();
      const path = `${folder}${started.slice(0, 10)}-run-${String(group).replace(/\D/g, '').slice(0, 6)}-${started.slice(11, 19).replace(/:/g, '')}-${randomUUID()}.md`;
      const name = { 'claude-code': 'Claude', codex: 'Codex', antigravity: 'Antigravity' }[harness] ?? 'Helper';
      const note = { bot, name, harness, model, tasks, started, ends };
      try { await call({ path, content: managedHelperNote(note) }); } catch { return null; }
      let shown = progressLines({ steps: [], state: 'working' }), pending = null, saving = null, timer = null, savedAt = at.getTime();
      const save = async () => {
        if (pending === null) return;
        const next = progressLines(pending);
        pending = null;
        const edits = [['status: ', 'status'], ['progress: ', 'progress'], ['', 'list']]
          .filter(([, key]) => next[key] !== shown[key]).map(([before, key]) => ({ old: before + shown[key], new: before + next[key] }));
        if (edits.length === 0) return;
        savedAt = now().getTime();
        try {
          await call({ path, args: { edits } });
          shown = next;
        } catch { /* the next report is saved over what the note still shows */ }
      };
      // The newest report waits out the rest of the minute, so a thread that goes quiet after it still shows it.
      const saveWhenDue = () => {
        if (saving !== null || pending === null) return;
        const wait = savedAt + NOTE_EVERY_MS - now().getTime();
        if (wait <= 0) saving = save().finally(() => { saving = null; saveWhenDue(); });
        else if (timer === null) {
          timer = later(() => { timer = null; saveWhenDue(); }, wait);
          timer?.unref?.();
        }
      };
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
          const last = pending;
          pending = null;
          clearTimeout(timer);
          await saving;
          const end = managedHelperEnd(outcome);
          const ended = `status: ${end.status}\nended: ${now().toISOString()}\noutcome: ${quoted(end.progress)}`;
          // A busy workspace refuses a save (seen live 2026-12-24), and a note never ended shows its
          // helper working until the run's time is up. So a refused end is tried again.
          for (const wait of [0, ...END_RETRY_MS]) {
            if (wait > 0) await new Promise((resolve) => { later(resolve, wait); });
            pending = last;
            await save();
            try {
              await call({ path, args: { edits: [{ old: `status: ${shown.status}`, new: ended }] } });
              return;
            } catch {
              // A helper may have edited its own note ("status: Done"), so the line isn't the one written here: end the
              // line that is there now.
              try {
                const note = await call({ id: path }, 'fetch');
                if (/^ended: /m.test(note)) return;
                const line = /^status: .*$/m.exec(note)?.[0];
                if (!line) return;
                await call({ path, args: { edits: [{ old: `\n${line}\n`, new: `\n${ended}\n` }] } });
                return;
              } catch { /* tried again, then the note keeps its status until its ends: time */ }
            }
          }
        },
      };
    },
  };
}
