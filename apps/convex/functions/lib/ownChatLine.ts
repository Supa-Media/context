/**
 * Whether Tex may tell a group chat's guest that they can text it on their own
 * (`docs/decisions/texting-assistant/own-chat-line.md`).
 *
 * This is the off switch, and it is off: nobody is told. The line may not reach a real group until its launch checks
 * have passed. At launch this body becomes the feature flag, asked of the chat's SPONSOR: the person it is said to has
 * no account, so there is no account of theirs to ask about.
 */

import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

/** On for the chats `sponsor` brought Tex into: false for everyone until launch. */
export async function ownChatLineOn(_ctx: QueryCtx, _sponsor: Id<"users">): Promise<boolean> {
  return false;
}
