/**
 * Moving a note between a workspace on somebody's computer and one in the cloud. The gateway makes the move
 * (`apps/mcp/src/http/moveAcrossRoute.js`), as it does for an agent, and says in words why not.
 */
import { moveNoteAcross } from "@context/sdk/operations";
import { ConvexError } from "convex/values";
import { gatewayOriginFrom } from "../../../meetings/gateway";
import { postWithGrant } from "../../../offline/folderTransport";
import type { ReachDeps } from "../pinnedReach";

export interface AcrossEnd { workspaceId: string; path: string }

/** Longer than the gateway waits for the computer over the few things it asks it. */
const WAIT_MS = 60_000;
const NOTHING = "That didn't work, and nothing was moved. Try again in a moment.";
const UNSURE = "No answer came back, so this may have moved. Look in both workspaces before you try again.";

/** The gateway's words are for an agent: here they lose the marks at the front and the steps only an agent takes. */
function spoken(text: string): string {
  if (text.startsWith("copied, but")) return "Copied, but the old one may still be here too. Compare the two before you trash either.";
  if (text.includes("could not be confirmed")) return UNSURE;
  const line = text.split("\n")[0]!.replace(/^(?:(?:not moved|permission denied|unavailable|conflict): )+/, "");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * What the gateway says did not come with it, or null. `cloud` is the end in the cloud. The grant is for the person's
 * own workspace, as an agent's is: it reaches every workspace they are in, and one for a workspace they only edit
 * could not read the private notes of their own computer.
 */
export async function moveAcross(reach: ReachDeps, endpoint: string, cloud: string, from: AcrossEnd, to: AcrossEnd): Promise<string | null> {
  const own = (await reach.workspaces().catch(() => [])).find((one) => one.kind === "personal")?.workspaceId ?? cloud;
  let grants = 0;
  const token = async (refresh: false | { rejected: string }) => {
    const grant = await reach.mint(own, refresh);
    grants += 1;
    return grant;
  };
  const reply = await moveNoteAcross.call((path, body) => postWithGrant({
    url: `${gatewayOriginFrom(endpoint)}${path}`, body: JSON.stringify(body), token, timeoutMs: WAIT_MS, retainDenial: true,
  }), { from, to });
  if (grants === 0) throw new ConvexError({ code: "STORAGE_FAILED", message: "Couldn't reach Context. Nothing was moved; try again in a moment." });
  const said = reply?.body as { ok?: unknown; text?: unknown } | null | undefined;
  if (reply?.status === 403) throw new ConvexError({ code: "FORBIDDEN", message: "You can't move this there." });
  // Refused before the move began: the gateway's own answer, not a lost one.
  // A 401 after a second grant is the first answer kept: what the second asking did was never heard.
  const refused = !(reply?.status === 401 && grants > 1) && reply !== null && (reply.status < 500 || (reply.status === 503 && typeof (reply.body as { error?: unknown } | null)?.error === "string"));
  if (refused && reply.status !== 200) throw new ConvexError({ code: "STORAGE_FAILED", message: NOTHING });
  if (reply?.status !== 200 || typeof said?.text !== "string") throw new ConvexError({ code: "STORAGE_FAILED", message: UNSURE });
  if (said.ok !== true) throw new ConvexError({ code: "STORAGE_FAILED", message: spoken(said.text) });
  return /^not moved with it: (.+?), which stay/m.exec(said.text)?.[1] ?? null;
}
