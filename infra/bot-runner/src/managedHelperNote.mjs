import { randomUUID } from 'node:crypto';

// Managed-run helper notes contain identifiers only, never assignment bodies or transcripts.
const IDENTIFIER = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/;
const MODEL = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const FAILURE = new Set(['spawn', 'killed-deadline', 'killed-shutdown', 'killed-idle', 'signal', 'exit', 'no-result', 'max-turns', 'error', 'empty-report', 'supervisor']);

const quoted = (value) => JSON.stringify(value);
const label = (value) => String(value ?? '').replace(/[\r\n\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80);

/** Task labels use only a validated note path and step, never a claim's untrusted free text. */
export function managedTask(tasks) {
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
  return ['---', 'kind: helper', `helper: ${quoted(helper)}`, `via: ${quoted(via)}`,
    `task: ${quoted(task)}`, `status: ${status === 'done' || status === 'stopped' ? status : 'working'}`, `progress: ${quoted(label(progress))}`,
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

/** `bots/<owner>/<bot>/about.md` → `bots/<owner>/<bot>/helpers/`; null for any card path that is not a clean note path. */
export function helperFolder(cardPath) {
  if (typeof cardPath !== 'string' || !IDENTIFIER.test(cardPath) || cardPath.includes('..') || !cardPath.includes('/')) return null;
  return cardPath.slice(0, cardPath.lastIndexOf('/') + 1) + 'helpers/';
}

/**
 * Writes one note per helper through the run's Context grant (the outbound intercept adds the token). Every call is
 * best effort: a failed write never stops or fails a helper.
 */
export function helperNotes({ url, folder, bot, harness = 'claude-code', request = fetch, now = () => new Date(), runEndsMs }) {
  if (!url || !folder) return null;
  const call = async (args) => {
    const response = await request(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: 'Bearer placeholder-injected', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'write', arguments: args } }),
    });
    if (!response.ok) throw new Error('write failed');
    const body = await response.text();
    const data = body.startsWith('data:') ? body.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n') : body;
    const result = JSON.parse(data);
    if (result.error || result.result?.isError) throw new Error('write failed');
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
      return {
        path,
        started,
        live: harness === 'claude-code',
        async finish(outcome) {
          const end = managedHelperEnd(outcome);
          try { await call({ path, args: { edits: [
            { old: 'status: working', new: `status: ${end.status}\nended: ${now().toISOString()}\noutcome: ${quoted(end.progress)}` },
          ] } }); } catch { /* the note keeps saying working until its ends: time */ }
        },
      };
    },
  };
}
