// Serialized for execution inside the container. Each reader must be self-contained.
/**
 * Claude Code's `--output-format stream-json --verbose`: one JSON object a line. An `assistant` line's text blocks are
 * what the bot said and its `tool_use` blocks the tools it called; a `user` line's `tool_result` blocks answer them by
 * id. `thinking` and `redacted_thinking` blocks are never read, and neither is the prompt. A line with a
 * `parent_tool_use_id` came from a helper agent.
 */
export function claudeCodeEventsOf(text, scrub = (value) => String(value ?? "")) {
  const MAX_EVENTS = 600;
  const MAX_TEXT = 4000;
  const MAX_RESULT = 240;
  const events = [];
  const byId = new Map();
  const short = (value, max) => {
    const s = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    return s.length > max ? s.slice(0, max) : s;
  };
  const resultText = (content) => {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content.map((part) => (part && part.type === "text" && typeof part.text === "string" ? part.text : part && part.type ? `[${part.type}]` : "")).join(" ");
  };
  for (const line of String(text).split("\n")) {
    if (events.length >= MAX_EVENTS) break;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!row || typeof row !== "object" || !row.message || !Array.isArray(row.message.content)) continue;
    const helper = typeof row.parent_tool_use_id === "string" && row.parent_tool_use_id !== "";
    for (const block of row.message.content) {
      if (!block || typeof block !== "object" || events.length >= MAX_EVENTS) continue;
      if (row.type === "assistant" && block.type === "text" && typeof block.text === "string" && block.text.trim() !== "") {
        events.push({ who: "bot", helper, text: block.text.slice(0, MAX_TEXT) });
      } else if (row.type === "assistant" && block.type === "tool_use" && typeof block.name === "string") {
        const event = { who: "tool", helper, name: short(block.name, 80), result: "", error: false, path: short(scrub(block.input?.path ?? block.input?.file_path ?? block.input?.id ?? block.id), 160) };
        if (typeof block.id === "string") byId.set(block.id, event);
        events.push(event);
      } else if (row.type === "user" && block.type === "tool_result" && byId.has(block.tool_use_id)) {
        const event = byId.get(block.tool_use_id);
        event.result = short(scrub(resultText(block.content)), MAX_RESULT);
        event.error = block.is_error === true;
        if (event.error) event.errorMessage = short(scrub(resultText(block.content)), 160);
      }
    }
  }
  return events;
}

/** The reader for each harness a Cloudflare run can start (`CLOUD_HARNESSES`). */
export function codexEventsOf(text, scrub = (value) => String(value ?? "")) {
  const events = [];
  for (const line of String(text).split("\n")) {
    if (events.length >= 600) break;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const item = row?.item;
    if (row?.type !== "item.completed" || !item) continue;
    if (item.type === "agent_message" && typeof item.text === "string") {
      events.push({ who: "bot", helper: false, text: item.text.slice(0, 4000) });
    } else if (["mcp_tool_call","command_execution","file_change","collab_tool_call","web_search"].includes(item.type)) {
      events.push({ who: "tool", helper: false, name: String(item.tool || item.type).slice(0, 80), result: "", error: item.status === "failed", path: scrub(item.arguments?.path ?? item.arguments?.id ?? item.id).slice(0, 160), errorMessage: scrub(item.error?.message).slice(0, 160) });
    }
  }
  return events;
}

export function googleEventsOf(text) {
  const events = [];
  for (const line of text.split("\n")) {
    if (events.length >= 600) break;
    try {
      const row = JSON.parse(line);
      if (row.event === "tool" && /^[a-zA-Z0-9_.-]{1,120}$/.test(row.name))
        events.push({who:"tool",helper:false,name:row.name,result:"",error:false});
      if (row.event === "result" && typeof row.result?.response === "string")
        events.push({who:"bot",helper:false,text:row.result.response.slice(0,4000)});
    } catch {}
  }
  return events;
}
