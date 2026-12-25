/**
 * The tokens a provider's streamed answer used, read as it passes through (SUPA-367). The answer is handed on byte for
 * byte; `done(model, usage)` is called once, before the answer closes, or when its reader leaves early with what had
 * been said by then. It never holds an answer: only the lines that carry a count are read, and nothing is kept of them.
 */

/** One line, or a whole answer that is not a stream, longer than this is not looked at for a count. */
const MAX_LINE = 1024 * 1024;
const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

function take(seen, text) {
  let said;
  try {
    said = JSON.parse(text);
  } catch {
    return;
  }
  // Anthropic names it `message`, OpenAI `response`.
  const message = said?.message ?? said?.response ?? said;
  if (typeof message?.model === "string") seen.model = message.model;
  const usage = message?.usage ?? said?.usage;
  if (usage === null || typeof usage !== "object") return;
  // Each count is the total so far, so the largest one said is the answer's.
  for (const [name, field] of [["input", "input_tokens"], ["output", "output_tokens"], ["cacheRead", "cache_read_input_tokens"], ["cacheWrite", "cache_creation_input_tokens"]]) seen.usage[name] = Math.max(seen.usage[name], count(usage[field]));
}

/** `body` passed on as it is, with `done` told what it used. */
export function countedBody(body, done) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const seen = { model: null, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  let line = "";
  let told = false;
  const tell = async () => {
    if (told) return;
    told = true;
    await done(seen.model, seen.usage);
  };
  const read = (text) => {
    const lines = `${line}${text}`.split("\n");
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
        read(`${decoder.decode()}\n`);
        await tell();
        return controller.close();
      }
      read(decoder.decode(part.value, { stream: true }));
      controller.enqueue(part.value);
    },
    async cancel(reason) {
      await Promise.allSettled([reader.cancel(reason), tell()]);
    },
  });
}
