/**
 * Where a server error was thrown, as frames that hold nothing but our own code's place (SUPA-256).
 *
 * `error.stack` is a string that starts with the error's message, and a message can hold a note's words, span several
 * lines, or be written to look like a frame. So the string is never read. V8 hands the same stack over as call sites
 * (`Error.prepareStackTrace`), and only four things are taken from each: that it is in our bundle, its function's name,
 * its line and its column. An error whose stack was already turned into a string has no call sites left: no frames.
 *
 * The Worker runs as one bundled file, dependencies included, so `ERROR_SOURCE_MAP` says which of its lines are ours
 * and which uploaded source map reads them back. The deploy writes it (`scripts/server-source-map.mjs`), as
 * `<file>/<map id>/<first>-<last>,<first>-<last>…`. Without it, or with a malformed one, there are no frames.
 */
const SETTING = /^([A-Za-z0-9_.-]{1,64}\.m?js)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/(\d{1,9}-\d{1,9}(?:,\d{1,9}-\d{1,9})*)$/;
/** `name`, `Class.name` or `Class.#name`. Anything else, a name made of words included, is sent as `?`. */
const FUNCTION_NAME = /^(?:[A-Za-z_$][\w$]{0,63}\.)?#?[A-Za-z_$][\w$]{0,63}$/;
const MAX_FRAMES = 50;

function readSetting(value) {
  const match = typeof value === "string" ? SETTING.exec(value) : null;
  if (!match) return null;
  return { file: match[1], id: match[2], ours: match[3].split(",").map((range) => range.split("-").map(Number)) };
}

/** V8's call sites for `error`, innermost first. The hook is in place for this one synchronous read. */
function callSites(error) {
  let sites = [];
  const before = Object.getOwnPropertyDescriptor(Error, "prepareStackTrace");
  try {
    Object.defineProperty(Error, "prepareStackTrace", {
      configurable: true,
      writable: true,
      value(target, given) {
        if (target === error && Array.isArray(given)) sites = given;
        // What a later reader of `error.stack` gets: where, without the message.
        return ["Error", ...given.map((site) => `    at ${site}`)].join("\n");
      },
    });
    void error.stack;
  } finally {
    if (before) Object.defineProperty(Error, "prepareStackTrace", before);
    else delete Error.prepareStackTrace;
  }
  return sites;
}

/** PostHog's frames for `error`, the throwing one last, as its own clients send them. Never throws. */
function safeStackFrames(error, setting) {
  try {
    const map = readSetting(setting);
    if (!map || !(error instanceof Error)) return [];
    const frames = [];
    for (const site of callSites(error).slice(0, MAX_FRAMES)) {
      const file = site.getFileName();
      const lineno = site.getLineNumber();
      const colno = site.getColumnNumber();
      if (typeof file !== "string" || file.slice(file.lastIndexOf("/") + 1) !== map.file) continue;
      if (!Number.isSafeInteger(lineno) || !Number.isSafeInteger(colno)) continue;
      if (!map.ours.some(([first, last]) => lineno >= first && lineno <= last)) continue;
      const name = site.getFunctionName();
      frames.push({
        platform: "web:javascript",
        // The setting's own name for the file, never the path the runtime gave.
        filename: map.file,
        // PostHog refuses the whole event when a frame has no `function`.
        function: typeof name === "string" && FUNCTION_NAME.test(name) ? name : "?",
        lineno,
        colno,
        in_app: true,
        chunk_id: map.id,
      });
    }
    return frames.reverse();
  } catch {
    return [];
  }
}

/** The one entry of `$exception_list`: a class, a fixed value, and frames when there are any. */
function safeException(type, error, setting) {
  const frames = safeStackFrames(error, setting);
  return { type, value: "[redacted]", ...(frames.length ? { stacktrace: { type: "raw", frames } } : {}) };
}

module.exports = { safeStackFrames, safeException };
