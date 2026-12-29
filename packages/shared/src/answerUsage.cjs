/**
 * The tokens a provider's streamed answer used, read as it passes through (SUPA-367). The answer is handed on byte for
 * byte; `done(model, usage)` is called once, before the answer closes, or when its reader leaves early with what had
 * been said by then. It never holds an answer: Messages mode also checks each event for a terminal stop.
 * Opt-in Messages parsing withholds the stop until accounting settles. The gateway reads the bots' own computers' answers with it (`http/loginOut.js`), and the bot runner its boxes' (`answerCount.js`).
 */

/** One line, or a whole answer that is not a stream, longer than this is skipped by default and refused in Messages mode. */
const MAX_LINE = 1024 * 1024;
const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

function take(seen, text, parsed) {
  let said;
  try {
    said = parsed ?? JSON.parse(text);
  } catch {
    return;
  }
  // Anthropic names it `message`, OpenAI `response`.
  const message = said?.message ?? said?.response ?? said;
  if (typeof message?.model === "string") seen.model = message.model;
  // OpenRouter also says which company answered, and what it charged for the answer.
  if (typeof message?.provider === "string") seen.more.provider = message.provider;
  const usage = message?.usage ?? said?.usage;
  if (usage === null || typeof usage !== "object") return;
  if (seen.observeCache && [usage.cache_read_input_tokens, usage.input_tokens_details?.cached_tokens]
    .some((value) => Number.isSafeInteger(value) && value >= 0)) seen.more.cacheMeasured = true;
  if (count(usage.cost) > 0) seen.more.usd = usage.cost;
  // Each count is the total so far, so the largest one said is the answer's.
  seen.usage.inputCached = Math.max(seen.usage.inputCached, count(usage.input_tokens_details?.cached_tokens));
  for (const [name, field] of [["input", "input_tokens"], ["output", "output_tokens"], ["cacheRead", "cache_read_input_tokens"], ["cacheWrite", "cache_creation_input_tokens"]]) seen.usage[name] = Math.max(seen.usage[name], count(usage[field]));
}

/**
 * The same counts as a bot's run on Cloudflare logs them (`infra/bot-runner/src/usage.js`). OpenAI's input includes what
 * it read from its cache (`inputCached`), Anthropic's does not. The dollars of the daily limit still take all of `input`
 * at its full price (`spend.js`): changing that moves when a bot stops, which is the owner's to decide.
 */
function tokenSplit({ input, output, cacheRead, cacheWrite, inputCached }) {
  return { fresh: Math.max(0, input - inputCached), cacheWrite, cacheRead: cacheRead + inputCached, output };
}

/** `body` passed on as it is, with `done(model, usage, more)` told what it used; `more` is `{provider?, usd?}`, plus incomplete on interrupted Messages streams. The caller owns the write deadline. */
function countedBody(body, done, { requireStop = false, wholeJSON = false, observeCache = false } = {}) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const seen = { observeCache, model: null, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, inputCached: 0 }, more: {} };
  let line = "";
  let stopped = false;
  let report;
  const tell = (complete = false) => {
    if (report) return report;
    if (requireStop && (!complete || !stopped)) seen.more.incomplete = true;
    report = Promise.resolve().then(() => done(seen.model, seen.usage, seen.more));
    return report;
  };
  let data = "";
  let cr = false;
  // A blank line dispatches one SSE event. CR, LF and CRLF are all valid.
  function messages(text) {
    if (stopped) return;
    if (!text) return;
    if (cr && text.startsWith("\n")) text = text.slice(1);
    cr = text.endsWith("\r");
    const lines = (line + text).split(/\r\n|\r|\n/);
    line = lines.pop();
    if (line.length > MAX_LINE) throw new Error("Messages line too long");
    for (const field of lines) {
      if (field === "") {
        const payload = data;
        data = "";
        if (!payload) continue;
        let event;
        try { event = JSON.parse(payload); } catch { throw new Error("Malformed Messages event"); }
        take(seen, payload, event);
        if (event?.type === "message_stop") {
          stopped = true;
          return;
        }
      } else if (field.startsWith("data:")) {
        data += field.slice(5).replace(/^ /, "") + "\n";
        if (data.length > MAX_LINE) throw new Error("Messages event too long");
      }
    }
  }
  const read = (text) => {
    if (requireStop) return messages(text);
    if (wholeJSON) {
      if (line.length + text.length > MAX_LINE) throw new Error("Oversize JSON answer");
      line += text;
      return;
    }
    const lines = (line + text).split("\n");
    line = lines.pop();
    if (line.length > MAX_LINE) line = "";
    for (const each of lines) if (each.includes('"usage"')) take(seen, each.replace(/^data:\s*/, ""));
  };
  return new ReadableStream({
    async pull(controller) {
      let part;
      try {
        part = await reader.read();
      } catch (error) {
        await tell();
        throw error;
      }
      if (part.done) {
        try {
          read(requireStop || wholeJSON ? decoder.decode() : decoder.decode() + "\n");
          if (wholeJSON) take(seen, line);
        }
        catch (error) { await tell(); throw error; }
        await tell(true);
        return controller.close();
      }
      try {
        read(decoder.decode(part.value, { stream: true }));
      } catch (error) {
        void reader.cancel(error).catch(() => {});
        await tell();
        throw error;
      }
      // An SSE client may disconnect as soon as the stop event arrives.
      if (requireStop && stopped) {
        try { await tell(true); } catch (error) {
          void reader.cancel(error).catch(() => {});
          throw error;
        }
      }
      controller.enqueue(part.value);
    },
    async cancel(reason) {
      if (!requireStop) return Promise.allSettled([reader.cancel(reason), tell()]);
      void reader.cancel(reason).catch(() => {});
      await tell();
    },
  });
}

module.exports = { countedBody, tokenSplit };
