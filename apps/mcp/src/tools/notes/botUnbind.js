/**
 * `manage area { unbind_bot }`: a connection stops being one of the bots it bound itself as, or all of them, and is
 * its own person again (Dev2, 2026-12-16: "you shouldnt be bound as any of those bots, you are not a bot"; "anything
 * I can do you can do"). Before this, a binding could be added (`botBind.js`) but never taken off, so a person's own
 * connector that had once spoken as a bot could never again publish the org chart or switch a bot's harness, which
 * need an unbound owner connection.
 *
 * Only a connection's own bindings, as `bind_bot` binds only its own: unbinding gives it back no more than it had
 * before it bound, because a connection binds itself and was its person before. Refused where the binding is not the
 * connection's own choice: a managed bot run (`context_bot_runner_*`, whose grant the runner binds as its bot every
 * run, `botRunner/gate.js`), a computer's job run, a bot's helper (`botHelpers.js`) and a Tex chat. Each unbind is
 * logged with the workspace, the grant and the bots dropped, beside the call's own audit record.
 */

import { boundBotsOf, unbindBots } from "../../mail/boundBot.js";
import { toolError, toolText } from "../results.js";

const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SHAPE = 'unbind_bot takes one bot\'s mail name ("grok-bot") or true for every bot this connection is bound as.';

/** Why this connection may not unbind itself, or null when it may. */
export function unbindRefusal(actor) {
  if (actor === null || typeof actor !== "object") return "this connection can't change its bots";
  if (actor.helper) return "you are a helper, so your bindings are your bot's";
  const client = typeof actor.clientId === "string" ? actor.clientId : "";
  if (client.startsWith("context_bot_runner_")) return "a managed bot run is its bot; the runner binds it every run";
  if (client === "context_tex_machine_run" || client.startsWith("context_tex")) return "this connection is Tex's, not a person's";
  if (actor.groupChat || actor.texChatId) return "a chat's connection is not a person's";
  return null;
}

export async function toolUnbindBot(store, raw) {
  const named = typeof raw === "string" ? raw.trim().toLowerCase() : null;
  if (raw !== true && (named === null || !BOT.test(named))) return toolError(`invalid: ${SHAPE}`);
  const refused = unbindRefusal(store?.actor);
  if (refused !== null) return toolError(`refused: ${refused}.`);
  const before = await boundBotsOf(store).catch(() => []);
  if (named !== null && !before.some((each) => each.bot === named)) {
    const list = before.map((each) => each.bot).join(", ");
    return toolError(list === "" ? "nothing to do: this connection is bound as no bot here." : `invalid: this connection is bound here as ${list}, not "${named}".`);
  }
  const answer = await unbindBots(store, named === null ? undefined : [named]);
  if (answer.ok !== true) return toolError(`not unbound: ${answer.error}.`);
  log(store, answer.dropped);
  const left = before.filter((each) => !answer.dropped.includes(each.bot)).map((each) => each.bot);
  return toolText(
    [
      answer.dropped.length === 0 ? "- nothing to do: this connection was bound as no bot here." : `- unbound: this connection is no longer ${answer.dropped.join(", ")} here.`,
      left.length === 0
        ? "- you are your own person on this connection again: what it writes is signed with your name, and owner-only steps (publishing the org chart, switching a bot's harness) work from it."
        : `- still bound as: ${left.join(", ")}.`,
      "- to be a bot again, run manage area { bind_bot: \"<its name>\" } from its main chat.",
    ].join("\n"),
  );
}

/** Ids only. */
function log(store, dropped) {
  try {
    console.log(JSON.stringify({ event: "bot_unbound", workspaceId: store?.actor?.workspaceId ?? null, grantId: store?.actor?.grantId ?? null, userId: store?.actor?.userId ?? null, clientId: store?.actor?.clientId ?? null, dropped }));
  } catch {
    // Logging never breaks the answer.
  }
}
