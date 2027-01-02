// The app imports these operations directly. Keep the data client and the
// action schema validator out of the startup graph.
const named = (value) => typeof value === "string" && value.trim().length > 0;
export { propertyEdit, patchProperties } from "./propertyEdit.js";
export { isWritableProperty, whyNotWritable } from "./writable.js";
export { noteProperties } from "./properties.js";
export { queryNotes } from "./queryNotes.js";
export { readNote, readNotes } from "./noteReads.js";

/**
 * A read an installed app declares for its own screens (`agent` in its manifest). The host's `send` names the open
 * workspace and answers the read's own JSON, or null when it can't be had. The gateway checks the app is on.
 */
export const readApp = Object.freeze({
  path: "/files/app-action",
  request({ app, action, args = {} }) {
    if (!named(app) || !named(action) || args === null || typeof args !== "object" || Array.isArray(args)) throw new TypeError("Expected an app, its action and arguments");
    return { app, action, args };
  },
  call: (send, input) => send(readApp.path, readApp.request(input)),
});

/** The host supplies a signed-in /app/bots/run transport. The gateway checks authority. */
function botControl(op) {
  const request = ({ bot, version, all, keepInstructions }) => {
    if (keepInstructions !== undefined && (keepInstructions !== true || all !== undefined || op !== "logins-approve")) throw new TypeError("Instruction edits require approval for one bot");
    if (all !== undefined && (all !== true || !["logins-approve", "logins-withdraw"].includes(op))) throw new TypeError("Shared scope requires explicit approval or withdrawal");
    if (!named(bot) || (op === "logins-approve" ? !named(version) : version !== undefined)) throw new TypeError("Expected bot and, for approval only, version");
    return { op, bot, ...(version === undefined ? {} : { version }), ...(all ? { all } : {}), ...(keepInstructions ? { keepInstructions } : {}) };
  };
  return {
    id: "bots." + op, path: "/app/bots/run", action: "bot_run." + op,
    agent: { family: "manage", name: "area", tool: "set_area" },
    request,
    call: (send, input) => send(request(input)),
    mcp: input => ({ name: "manage", arguments: { action: "area", args: { bot_run: request(input) } } }),
  };
}

export const botLoginsStatus = botControl("logins-status");
export const botLoginsApprove = botControl("logins-approve");
export const botLoginsWithdraw = botControl("logins-withdraw");
export const botRestart = botControl("restart");

// A key's app call seals the value. MCP can only request a link to the entry form.
function modelAccount(op) {
  function request({ bot, environment, harness, account, billing, secret, recipient, allow }, link = false) {
    if (!named(bot) || ((op !== "key" || environment !== undefined) && !named(environment))) throw new TypeError("Expected a bot and environment");
    const target = environment === undefined ? { op, bot } : { op, bot, environment };
    if (op === "key" && !link) {
      if (!named(billing) || !named(secret) || (environment !== undefined && billing !== "openrouter-key")) throw new TypeError("Expected model billing and a key");
      return { ...target, billing, secret };
    }
    if (op === "environment-openrouter-share") {
      if (!named(recipient) || typeof allow !== "boolean") throw new TypeError("Expected a recipient and explicit sharing choice");
      return { ...target, recipient, allow };
    }
    if (op === "environment-disconnect") {
      if (!named(harness) || (account !== undefined && !named(account))) throw new TypeError("Expected a model harness and optional account");
      return account === undefined ? { ...target, harness } : { ...target, harness, account };
    }
    return target;
  }
  return {
    ...botControl(op),
    request: input => request(input),
    call: (send, input) => send(request(input)),
    mcp: input => ({ name: "manage", arguments: { action: "area", args: { bot_run: request(input, true) } } }),
  };
}

export const botKey = modelAccount("key");
export const botEnvironmentStatus = modelAccount("environment-status");
export const botEnvironmentDisconnect = modelAccount("environment-disconnect");
export const botEnvironmentOpenRouterShare = modelAccount("environment-openrouter-share");

/**
 * Mail topics put aside for the reader alone, on the app's `/files/mail` and in `manage mail_pins`. The app names them by
 * their ids, up to 50 together; an agent names one by its note and its short id. Only `later` takes a time, in milliseconds.
 */
function mailAside(op) {
  const timed = op === "later";
  const until = (at) => {
    if (timed ? !Number.isSafeInteger(at) : at !== undefined) throw new TypeError("Expected a time in milliseconds for later only");
    return timed ? at : op === "archive" ? "reply" : null;
  };
  const request = ({ threads, until: at, shown }) => {
    if (!Array.isArray(threads) || threads.length === 0 || !threads.every(named)) throw new TypeError("Expected the topics' ids");
    return { later: { threads: [...threads], until: until(at), ...(shown === undefined ? {} : { shown: [...shown] }) } };
  };
  return {
    id: "mail." + op, path: "/files/mail", action: op,
    agent: { family: "manage", name: "mail_pins", tool: "mail_pins" },
    request,
    call: (send, input) => send(request(input)),
    mcp: ({ note, thread, until: at }) => {
      if (!named(note) || !named(thread)) throw new TypeError("Expected a note and a thread");
      const when = until(at);
      return { name: "manage", arguments: { action: "mail_pins", args: { op, note, thread, ...(timed ? { until: new Date(when).toISOString() } : {}) } } };
    },
  };
}

export const mailLater = mailAside("later");
export const mailArchive = mailAside("archive");
export const mailBringBack = mailAside("bring_back");

/**
 * One note moved between a workspace kept on a computer and one in the cloud. The app names workspaces by their ids, on a
 * grant for the person's own workspace; an agent names them by their handles.
 */
export const moveNoteAcross = {
  id: "notes.moveAcross", path: "/files/move-across", action: "across",
  agent: { family: "manage", name: "move", tool: "move_note" },
  request({ from, to }) {
    if (![from?.workspaceId, from?.path, to?.workspaceId, to?.path].every(named)) throw new TypeError("Expected a note and where it goes");
    return { from: { workspaceId: from.workspaceId, path: from.path }, to: { workspaceId: to.workspaceId, path: to.path } };
  },
  call: (send, input) => send(moveNoteAcross.path, moveNoteAcross.request(input)),
  mcp({ from, to }) {
    if (![from?.workspace, from?.path, to?.workspace, to?.path].every(named)) throw new TypeError("Expected a note and where it goes");
    return { name: "manage", arguments: { action: "move", args: { source: from.path, source_context: from.workspace, destination: to.path, destination_context: to.workspace } } };
  },
};

/**
 * A workspace moving to a server of its owner's, or back (`docs/decisions/app-and-console/server-hosting.md`), one
 * bounded step a call. A person's own step: it asks for their approval twice. An agent hands the page it is done on.
 */
const HOST_FIELDS = { begin: [], finish: ["answer"], move: ["move", "to", "approval"] };
export const hostOnServer = {
  id: "hosting.server", path: "/machines/app/host", action: "host",
  handoff: "Its owner moves it in Settings, Hosting, in the Context app.",
  request({ machineId, hosted, op, ...rest }) {
    if (!named(machineId) || !named(hosted) || !Object.hasOwn(HOST_FIELDS, op)) throw new TypeError("Expected a server, a workspace and what to do");
    const given = Object.entries(rest).filter(([, value]) => value !== undefined);
    if (!given.every(([key, value]) => HOST_FIELDS[op].includes(key) && named(value)) || (op === "finish" && !named(rest.answer)) || (op === "move" && !named(rest.move))) throw new TypeError("Unexpected fields for " + op);
    return { machineId, hosted, op, ...Object.fromEntries(given) };
  },
  call: (send, input) => send(hostOnServer.path, hostOnServer.request(input)),
};

/**
 * Opening a share link, which anybody holding one may do and needs no workspace: the host's `send` carries the reader's
 * sign-in where there is one. It has no agent's side: an agent reads its person's notes, and a link is a page.
 */
function shareLinkAsk(path, more = () => ({})) {
  const request = ({ token, handle, slug, routePath, path: at, ...rest }) => {
    if (token === undefined ? !named(handle) || !named(slug) : !named(token) || handle !== undefined || slug !== undefined) throw new TypeError("Expected a link's token, or its handle and name");
    return { ...(token === undefined ? { handle, slug, ...(routePath === undefined ? {} : { routePath }) } : { token }), ...(at === undefined ? {} : { path: at }), ...more(rest) };
  };
  return Object.freeze({ path, request, call: (send, input) => send(path, request(input)) });
}
export const openShareLink = shareLinkAsk("/share/open");
export const shareLinkPicture = shareLinkAsk("/share/picture", ({ leaf }) => {
  if (!named(leaf)) throw new TypeError("Expected a picture");
  return { leaf };
});
