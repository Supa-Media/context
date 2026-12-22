import { describe, expect, it } from "@jest/globals";
import { afterSignIn, askForCode, OPEN_RETRY_MS, openLink, phoneEnding, stepAfter, toOrdinarySignIn } from "../features/signInLink/signInLink";

/**
 * A link Tex texted opens sign-in and never signs in by itself (Q14, Sayo and Billy, 2026-11-30): the page asks for
 * the code texted to the phone, or sends them to the ordinary sign-in.
 */
describe("a link Tex texted", () => {
  const open = (sent: string, next = "/console/@ada?settings=integrations") => ({ status: "open" as const, ending: "0100", next, sent });

  it("asks for the code only when one was texted", () => {
    expect(stepAfter(open("sent"))).toEqual({ step: "code" });
    expect(stepAfter({ status: "spent", next: "/console/@ada" })).toEqual({ step: "expired" });
  });

  // Dev, 2026-12-21: a press that sends nothing stays on the button, never the email sign-in.
  it("stays on the button and says why when no code went", () => {
    for (const answer of [null, ...["too_many", "paused", "unavailable", "failed"].map((sent) => open(sent))]) {
      const step = stepAfter(answer);
      expect(step.step).toBe("ask");
      expect(step.step === "ask" && step.error).toBeTruthy();
    }
  });

  it("texts again on the next press once the link said nothing was sent", async () => {
    const calls: string[] = [];
    const press = (last: Parameters<typeof askForCode>[0]) =>
      askForCode(last, {
        open: async () => (calls.push("open"), open("failed")),
        resend: async () => (calls.push("resend"), { status: "sent" }),
      });
    const first = await press(null);
    expect(stepAfter(first).step).toBe("ask");
    expect(stepAfter(await press(first))).toEqual({ step: "code" });
    expect(calls).toEqual(["open", "resend"]);
    const dropped = await askForCode(first, { open: async () => open("sent"), resend: async () => { throw new Error("offline"); } });
    expect(stepAfter(dropped).step).toBe("ask");
  });

  it("names the phone by its last four digits only: the link never carries the number", () => {
    expect(phoneEnding(open("sent").ending)).toBe("the phone ending in 0100");
  });

  it("goes where it was made for once the code signs in", () => {
    expect(afterSignIn(open("sent"))).toBe("/console/@ada?settings=integrations");
  });

  it("keeps the way to the same place for whoever picks the ordinary sign-in", () => {
    expect(toOrdinarySignIn({ status: "spent", next: "/console/@ada?settings=integrations" })).toBe(
      `/login?next=${encodeURIComponent("/console/@ada?settings=integrations")}`,
    );
    expect(toOrdinarySignIn(open("too_many", "/console/@ada"))).toBe(`/login?next=${encodeURIComponent("/console/@ada")}`);
    expect(toOrdinarySignIn({ status: "spent" })).toBe("/login");
    expect(toOrdinarySignIn(null)).toBe("/login");
  });

  // A phone's browser brought up from Messages can drop its first connection.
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
    expect([never, calls]).toEqual([null, OPEN_RETRY_MS.length + 1]);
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
