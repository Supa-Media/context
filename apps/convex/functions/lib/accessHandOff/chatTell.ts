/**
 * The action's half of telling a chat's objects what its running turns read now (`chatConnection.ts` `tellChat`).
 *
 * Every token is worked out and told by itself, a few at a time, and all of them are tried before any failure is told:
 * one person's object that does not answer never keeps another's turn from ending. A token that reads nothing any more is
 * ended, and one its object has nothing for is asked again: its sign-in may still be on the way there.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ChatToken } from "./chatRows";
import { chatConnectionId } from "./chatTokens";

const AT_ONCE = 8;

interface Connections {
  put(rows: unknown[]): Promise<unknown>;
  revoke(grantId: string, at: number): Promise<unknown>;
}

const said = (answer: unknown): answer is Record<string, unknown> => answer !== null && typeof answer === "object" && typeof (answer as { error?: unknown }).error !== "string";

/**
 * True when every object took what it was told. `rowOf` is the connection of a token as it reads now, or null, and
 * when that was read: an end is told with that clock, so it holds against a connection worked out before it and still on its
 * way.
 */
export async function tellHeld(tokens: readonly ChatToken[], rowOf: (token: ChatToken) => Promise<{ at: number; row: unknown }>, connectionsOf: (personal: Id<"workspaces">) => Connections | null): Promise<boolean> {
  const one = async (token: ChatToken): Promise<boolean> => {
    const connections = connectionsOf(token.personal);
    if (connections === null) return false;
    const { at, row } = await rowOf(token);
    if (row !== null) return said(await connections.put([row]));
    const answer = await connections.revoke(chatConnectionId(token.hash), at);
    return said(answer) && answer.revoked === true;
  };
  let all = true;
  for (let from = 0; from < tokens.length; from += AT_ONCE) {
    const told = await Promise.allSettled(tokens.slice(from, from + AT_ONCE).map(one));
    if (!told.every((answer) => answer.status === "fulfilled" && answer.value)) all = false;
  }
  return all;
}
