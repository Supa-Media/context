/** Permission prompts over the made-up mail: two held in the team's workspace, one in the person's own, and one Tex asked in its chat, which is held in their own too. */

import { useCallback, useMemo, useState } from "react";
import type { Approval, TexText } from "../../../../approvals/gateway";
import { promptsOf, type PromptsPort } from "../data/prompts";
import { FAKE_NOW } from "./mail";

const MINUTE = 60_000;
const approval = (id: string, summary: string, tool: string, args: Record<string, unknown>, client: string, ago: number): Approval => ({ id, summary, tool, args, audience: null, client, createdAt: FAKE_NOW - ago * MINUTE, expiresAt: FAKE_NOW + 50 * MINUTE, kind: null });

export const FAKE_HELD: Readonly<Record<string, string>> = { p1: "w-team", p2: "w-team", p3: "w-own" };
export const FAKE_APPROVALS: Approval[] = [
  approval("p1", "share projects/slipway/slipway-plan.md with anyone who has the link", "write_note", { path: "projects/slipway/slipway-plan.md", share: "anyone" }, "Claude Desktop", 6),
  approval("p2", 'send an email to orla@example.com, "Timber for the ramp"', "send_email", { to: "orla@example.com", subject: "Timber for the ramp", body: "Hi Orla, can you hold twelve larch boards for us until Friday? Ada" }, "ChatGPT", 14),
  approval("p3", "make a workspace called Garden shed", "manage", { action: "create_workspace", args: { name: "Garden shed", slug: "garden-shed" } }, "Claude Desktop", 20),
];
export const FAKE_TEXTS: TexText[] = [{ id: "t1", summary: 'send an email to harbor.office@example.com, "Mooring fees for June"', tool: "send_email", createdAt: FAKE_NOW - 2 * MINUTE, expiresAt: FAKE_NOW + 50 * MINUTE }];

export function useFakePrompts(): PromptsPort {
  const [answered, setAnswered] = useState<Readonly<Record<string, "approved" | "declined">>>({});
  const decide = useCallback((id: string, action: string) => setAnswered((was) => ({ ...was, [id]: action === "deny" ? "declined" : "approved" })), []);
  return useMemo(
    () =>
      promptsOf(
        {
          available: true,
          phase: "listed",
          loading: false,
          items: FAKE_APPROVALS.filter((each) => answered[each.id] === undefined),
          texts: FAKE_TEXTS,
          heldIn: (id) => FAKE_HELD[id] ?? null,
          ownFailed: false,
          decided: FAKE_APPROVALS.flatMap((each) => (answered[each.id] === undefined ? [] : [{ approval: each, outcome: answered[each.id]!, note: null, at: FAKE_NOW }])),
          error: null,
          busyId: null,
          notice: null,
          refresh: () => {},
          relist: () => {},
          decide,
        },
        "w-team",
        "w-own",
      ),
    [answered, decide],
  );
}
