import { MCP_ENDPOINT } from "../console/placeholderData";
import type { AppChatRow } from "../tex/chat/appChatGateway";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Yesterday's talk, and with `now` one that is going on. */
function said(now: boolean): AppChatRow[] {
  const at = Date.now();
  const old: AppChatRow[] = [
    { id: "o1", who: "me", kind: "text", text: "Move Friday's walk to 3", at: at - DAY - 4 * MIN },
    { id: "o2", who: "tex", kind: "text", text: "Done. It is at 3:00 PM on Friday, and Sam can see the change.", at: at - DAY - 3 * MIN },
  ];
  if (!now) return old;
  return [
    ...old,
    { id: "n1", who: "me", kind: "text", text: "What is left before the refit?", at: at - 6 * MIN },
    { id: "n2", who: "tex", kind: "text", text: "Two things on [Harbor refit](https://context.lc/note/@harbor-crew/projects/refit.md):\n\n- The crane booking is not confirmed. **Sam said Thursday.**\n- Nobody has the paint order yet.\n\nWant me to ask Sam about the crane?", at: at - 5 * MIN },
    { id: "n3", who: "me", kind: "text", text: "Yes please", at: at - MIN },
    { id: "n4", who: "tex", kind: "text", text: "Asked. I will tell you when Sam answers.", at: at - MIN / 2 },
  ];
}

/** A gateway that is not there, so nothing on this screen asks a real one. */
export const NO_GATEWAY = "https://gateway.invalid/mcp";

/** Stands in for that gateway, and for the real one a few pages name for themselves: it has Tex's chat and nothing else. What the page fetches elsewhere goes where it did. */
export function standInForTex(now: boolean): void {
  if (typeof window === "undefined" || typeof window.fetch !== "function") return;
  const real = window.fetch.bind(window);
  const rows = said(now);
  let version = 1;
  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (![NO_GATEWAY, MCP_ENDPOINT].some((gateway) => url.startsWith(new URL(gateway).origin))) return real(input, init);
    if (url.includes("/approvals")) return new Response('{"approvals":[]}', { status: 200, headers: { "content-type": "application/json" } });
    if (!url.endsWith("/tex/app-chat")) return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
    const ask = JSON.parse(String(init?.body ?? "{}")) as { op?: string; since?: string; text?: string };
    const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    if (ask.op === "send") {
      const id = `s${rows.length}`;
      rows.push({ id, who: "me", kind: "text", text: ask.text ?? "", at: Date.now() });
      version += 1;
      setTimeout(() => {
        rows.push({ id: `${id}a`, who: "tex", kind: "text", text: "Looking at that now. Nothing else is waiting on you.", at: Date.now() });
        version += 1;
      }, 1_200);
      return answer({ msgId: id });
    }
    if (ask.op === "wait") for (let tries = 0; tries < 60 && ask.since === `v${version}`; tries += 1) await new Promise((done) => setTimeout(done, 300));
    return answer({ rows, digest: `v${version}` });
  };
}
