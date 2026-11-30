/**
 * THE ACTIONS THE SHARING JUDGE IS ASKED ABOUT FOR A CHANGE THE CONTROL PLANE MAKES, NAMED ONCE FOR BOTH SIDES
 * (`docs/decisions/texting-assistant/tex-service.md`, "The main texted turn in Tex's Worker").
 *
 * Tex's vault tool (in Tex's repository) asks the judge before it shares a login, and
 * Context judges the same action again inside `tex_control`'s `vaultText` (`apps/mcp/src/tools/texControl.js`), so a
 * share is judged on the person's kept words whoever sends it. One copy, so the two never ask about different things.
 */

"use strict";

/** Sharing one of the person's saved logins, keys or cards. */
const VAULT_SHARE_ACTION = "let more people (or a group chat) use one of the person's saved logins, keys or cards through their AIs";

/** Sharing an answer held from a group chat, in the chat `chat` (its name, or "the group"). */
function heldShareAction(chat) {
  return `share ${chat}'s held answer`;
}

module.exports = { VAULT_SHARE_ACTION, heldShareAction };
