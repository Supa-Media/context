import { describe, expect, it } from "@jest/globals";
import { afterSignIn, codeSentTo, toOrdinarySignIn } from "../features/signInLink/signInLink";

/**
 * A link Tex texted opens sign-in and never signs in by itself (Q14, Sayo and Billy, 2026-11-30): the page asks for
 * the code texted to the phone, or sends them to the ordinary sign-in.
 */
describe("a link Tex texted", () => {
  const open = (sent: string, next = "/console/@ada?settings=integrations") => ({ status: "open" as const, phone: "+15555550100", next, sent });

  it("asks for the code only when one was texted", () => {
    expect(codeSentTo(open("sent"))).toBe("+15555550100");
    for (const sent of ["too_many", "paused", "unavailable", "failed"]) expect(codeSentTo(open(sent))).toBeNull();
    expect(codeSentTo({ status: "spent", next: "/console/@ada" })).toBeNull();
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

  it("never leaves the app", () => {
    for (const next of ["https://evil.example", "//evil.example/x", "javascript:alert(1)"]) {
      for (const target of [afterSignIn(open("sent", next)), toOrdinarySignIn(open("failed", next))]) {
        expect(target.startsWith("/")).toBe(true);
        expect(target.startsWith("//")).toBe(false);
      }
    }
  });
});
