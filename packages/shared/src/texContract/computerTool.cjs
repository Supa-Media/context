/**
 * Tex's tools for a person's own computers, as Tex and the gateway both name them
 * (docs/decisions/texting-assistant/machines.md, computer-setup.md).
 *
 * The work is the gateway's (`apps/mcp/src/machines/texActions.js`, `forJobs.js`, `forTurn.js`, `groupAsk.js`),
 * reached by Tex over MCP like any tool (in Tex's repository):
 *
 *  - `tex_computers`: the tool the model calls, `send` action `computers`;
 *  - `tex_machines`: the computers a chat turn may name (`list`), how a job picks one (`pick`), and the turn's
 *    words about them (`words`). Not offered to any model;
 *  - `tex_machine_thumb`: a computer owner's tapback on the chat's ask to run a job there. Not offered to any model.
 *
 * Only Tex's own texting clients may call any of them (`TEX_MACHINE_TOOLS`, `apps/mcp/src/machines/texTools.js`).
 */

const { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } = require("./texClients.cjs");

const COMPUTER_TOOL = "tex_computers";
const MACHINE_TOOL = "tex_machines";
const MACHINE_THUMB_TOOL = "tex_machine_thumb";
/** Every tool here: answered by the gateway for Tex's texting clients only, and never listed. */
const TEX_MACHINE_TOOLS = Object.freeze(new Set([COMPUTER_TOOL, MACHINE_TOOL, MACHINE_THUMB_TOOL]));

/** The argument Tex lays its own facts under (the person's words, the judge's answer); never the model's. */
const TEX_FACTS = "_tex";

/**
 * The Context flag that ends lending a computer to a group chat (SUPA-367, Seyi, 2026-12-24): a group's long work runs
 * in Tex's cloud. The control plane decides it (`apps/convex/functions/texMachineChats.ts`); everyone else only words it.
 */
const NO_GROUP_LENDING_FLAG = "tex.no-group-lending";

const COMPUTER_DOES = Object.freeze(["list", "setup_prompt", "pair", "lend", "unlend", "rename", "limits", "more_time", "bots", "install", "sign_in", "sign_in_code", "disconnect"]);
const SETUP_SYSTEMS = Object.freeze(["mac", "linux", "headless"]);
/** When bots and other people's jobs may start on a computer, and whose bots may run there (`do: "bots"`). */
const COMPUTER_WHEN = Object.freeze(["never", "away", "always"]);
const COMPUTER_BOTS = Object.freeze(["none", "mine", "workspace"]);
const CODING_TOOLS = Object.freeze({ claude: "Claude Code", codex: "Codex" });
const CHAT_KEY = /^[0-9a-f]{64}$/;

/** What lending adds to the tool, left out of it once lending has ended (`computerToolDefinition`). */
const LENDING_DOES = Object.freeze(["lend", "unlend"]);
const LENDING_ARGS = Object.freeze(["who", "ask_first"]);
const LENDING_WORDS =
  "lend / unlend (lend it to this group chat or take it back, who: everyone, me, or @handles, ask_first true or false; a group only), ";

/** What bots on people's own computers add to it, left out while `bots.own-computers` is off for the person. */
const BOTS_DOES = Object.freeze(["bots"]);
const BOTS_ARGS = Object.freeze(["when", "bots"]);
const BOTS_WORDS =
  "bots (when bots and other people's jobs may start on it: when never, away (only while they are not using it) or always; " +
  "and whose bots may run on it: bots none, mine (their own) or workspace (every bot of its workspace)), ";

const COMPUTER_TOOL_DEFINITION = Object.freeze({
  name: COMPUTER_TOOL,
  description:
    "Set up and run the person's own computers yourself, instead of sending them to buttons: never tell them to do in the app what this does. " +
    "do: list (their computers and how each is set), setup_prompt (the prompt for Claude Code or Codex on a computer that isn't paired yet; pass system mac, linux or headless), " +
    "pair (approve the code its runner shows, passed exactly as they texted it; their own texts only), " +
    LENDING_WORDS +
    "rename (name), limits (slots, day_hours, week_hours, others_day_hours), " +
    "more_time (hours, today only), " +
    BOTS_WORDS +
    "install (tool claude or codex), sign_in (tool; texts them the link; their own texts only), sign_in_code (code they texted back), disconnect. " +
    "computer names one of theirs; leave it out when they have one. What only they can do: paste the prompt into their agent (or run it), sign in to their own account on the page " +
    "the link opens, and text you the code. Say just that, and do the rest.",
  inputSchema: {
    type: "object",
    properties: {
      do: { type: "string", enum: COMPUTER_DOES },
      computer: { type: "string" },
      system: { type: "string", enum: SETUP_SYSTEMS },
      code: { type: "string" },
      who: { type: "string" },
      ask_first: { type: "boolean" },
      name: { type: "string" },
      tool: { type: "string", enum: Object.keys(CODING_TOOLS) },
      hours: { type: "number" },
      slots: { type: "integer" },
      day_hours: { type: "number" },
      week_hours: { type: "number" },
      others_day_hours: { type: "number" },
      when: { type: "string", enum: COMPUTER_WHEN },
      bots: { type: "string", enum: COMPUTER_BOTS },
    },
    required: ["do"],
  },
});

/**
 * The tool as a turn is offered it: whole, or without lending where `tex.no-group-lending` is on (`lending: false`),
 * and without whose bots may use a computer where `bots.own-computers` is off (`bots: false`).
 */
function computerToolDefinition({ lending = true, bots = true } = {}) {
  if (lending && bots) return COMPUTER_TOOL_DEFINITION;
  const gone = [...(lending ? [] : [[LENDING_DOES, LENDING_ARGS, LENDING_WORDS]]), ...(bots ? [] : [[BOTS_DOES, BOTS_ARGS, BOTS_WORDS]])];
  const does = gone.flatMap(([each]) => each);
  const args = gone.flatMap(([, each]) => each);
  const { properties, ...schema } = COMPUTER_TOOL_DEFINITION.inputSchema;
  const kept = Object.fromEntries(Object.entries(properties).filter(([name]) => !args.includes(name)));
  return {
    ...COMPUTER_TOOL_DEFINITION,
    description: gone.reduce((words, [, , each]) => words.replace(each, ""), COMPUTER_TOOL_DEFINITION.description),
    inputSchema: { ...schema, properties: { ...kept, do: { ...properties.do, enum: COMPUTER_DOES.filter((each) => !does.includes(each)) } } },
  };
}

/** The `send` action the tool is shown as (`sixTools.js`). */
const COMPUTER_SEND_ACTIONS = Object.freeze({
  computers: { tool: COMPUTER_TOOL, summary: "Set up and run their own computers yourself: list, setup prompt, pair by texted code, lend to this group, rename, limits, more time, install, sign in, disconnect." },
});

/**
 * Whether a texted turn is offered `tex_computers`: a person's own texts, or a group chat's turn, and never a
 * guest's tag or a grant without its person.
 */
function computerToolOffered(session, group) {
  const own = session?.actorClientId === TEXTS_CLIENT_ID && group === null;
  const groupKey = session?.actorClientId === TEXTS_GROUP_CLIENT_ID && CHAT_KEY.test(session.texChatId ?? "") ? session.texChatId : null;
  if (!own && groupKey === null) return false;
  return !(group?.guestTagger === true || typeof session.actorUserId !== "string" || session.actorUserId === "");
}

/** The agents `delegate` reaches on the web that a paired computer runs itself. */
const COMPUTER_AGENTS = Object.freeze(new Set(["claude-code", "codex"]));

/** Every paired computer with Claude Code or Codex on it, online or not (to name an offline one in words). */
function codeToolComputers(machines) {
  return (Array.isArray(machines) ? machines : []).filter((machine) => (machine?.tools ?? []).some((tool) => tool === "claude" || tool === "codex"));
}

/**
 * The computers code can go to: Claude Code or Codex on them, and online. An offline computer never starts a job
 * (running-the-shop m112: "the fixes didn't start because the Mac is offline"), so it is not a code road.
 */
function codeComputers(machines) {
  return codeToolComputers(machines).filter((machine) => machine?.online === true);
}

module.exports = {
  COMPUTER_TOOL,
  MACHINE_TOOL,
  MACHINE_THUMB_TOOL,
  TEX_MACHINE_TOOLS,
  TEX_FACTS,
  NO_GROUP_LENDING_FLAG,
  COMPUTER_DOES,
  COMPUTER_WHEN,
  COMPUTER_BOTS,
  SETUP_SYSTEMS,
  CODING_TOOLS,
  CHAT_KEY,
  COMPUTER_TOOL_DEFINITION,
  computerToolDefinition,
  COMPUTER_SEND_ACTIONS,
  computerToolOffered,
  COMPUTER_AGENTS,
  codeComputers,
  codeToolComputers,
};
