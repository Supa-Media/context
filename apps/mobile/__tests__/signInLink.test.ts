import { describe, expect, it } from "@jest/globals";
import { afterSignIn, codeSentTo, OPEN_RETRY_MS, openLink, toOrdinarySignIn } from "../features/signInLink/signInLink";

/**
 * A link Tex texted opens sign-in and never signs in by itself (Q14, Sayo and Billy, 2026-11-30): the page asks for
 * the code texted to the phone, or sends them to the ordinary sign-in.
 */
describe("a link Tex texted", () => {
  const open = (sent: string, next = "/console/@ada?settings=integrations") => ({ status: "open" as const, ending: "0100", next, sent });

  it("asks for the code only when one was texted", () => {
    expect(codeSentTo(open("sent"))).toBe("the phone ending in 0100");
    for (const sent of ["too_many", "paused", "unavailable", "failed"]) expect(codeSentTo(open(sent))).toBeNull();
    expect(codeSentTo({ status: "spent", next: "/console/@ada" })).toBeNull();
  });

  it("names the phone by its last four digits only: the link never carries the number", () => {
    const shown = codeSentTo(open("sent"))!;
    expect(shown.replace(/\D/g, "")).toBe("0100");
    expect(shown).not.toContain("5550100");
  });

  it("goes where it was made for once the code signs in", () => {
    expect(afterSignIn(open("sent"))).toBe("/console/@ada?settings=integrations");
  });

  it("falls back to the ordinary sign-in, on the way to the same place, when spent or no code went", () => {
    expect(toOrdinarySignIn({ status: "spent", next: "/console/@ada?settings=integrations" })).toBe(
      `/login?next=${encodeURIComponent("/console/@ada?settings=integrations")}`,
    );
    expect(toOrdinarySignIn(open("too_many", "/console/@ada"))).toBe(`/login?next=${encodeURIComponent("/console/@ada")}`);
    expect(toOrdinarySignIn({ status: "spent" })).toBe("/login");
  });

  // Dev, 2026-12-21: the first tap landed on the email sign-in and the second worked. The first connection had dropped
  // before the server saw the opening, and the page took that for a dead link.
  it("tries again when the connection drops, and asks for the code once it answers", async () => {
    const waits: number[] = [];
    let calls = 0;
    const answer = await openLink(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error("Connection lost while action was in flight");
        return open("sent");
      },
      async (ms) => void waits.push(ms),
    );
    expect(answer).toEqual(open("sent"));
    expect(calls).toBe(3);
    expect(waits).toEqual(OPEN_RETRY_MS.slice(0, 2));
  });

  it("takes an answer as final, and gives up on one that never comes", async () => {
    let calls = 0;
    const spent = await openLink(async () => ((calls += 1), { status: "spent", next: "/x" }), async () => undefined);
    expect([spent, calls]).toEqual([{ status: "spent", next: "/x" }, 1]);
    calls = 0;
    const never = await openLink(async () => { calls += 1; throw new Error("offline"); }, async () => undefined);
    expect([never, calls]).toEqual([{ status: "spent" }, OPEN_RETRY_MS.length + 1]);
  });

  it("never leaves the app", () => {
    for (const next of ["https://evil.example", "//evil.example/x", "javascript:alert(1)"]) {
      for (const target of [afterSignIn(open("sent", next)), toOrdinarySignIn(open("failed", next))]) {
        expect(target.startsWith("/")).toBe(true);
        expect(target.startsWith("//")).toBe(false);
      }
    }
  });
});
