/**
 * The invitation offered to somebody who already has a workspace (t116):
 * `features/invite/invitationOffer.ts`.
 *
 * Sabotage (temporary local edits, reverted; failures measured):
 *   `invitationToOffer` ignoring `ownsWorkspace`           1
 *   the copy naming the inviter's handle                  1
 */

import { describe, expect, it } from "@jest/globals";
import { invitationNoticeCopy, invitationToOffer, type WaitingInvitation } from "../features/invite/invitationOffer";

const acme: WaitingInvitation & { invitedByHandle: string } = {
  token: "tok_acme",
  slug: "acme-test",
  displayName: "Acme",
  role: "editor",
  invitedByHandle: "sam",
};
const beta: WaitingInvitation = { token: "tok_beta", slug: "beta-test", displayName: "Beta", role: "member" };
const none = new Set<string>();

describe("invitationToOffer", () => {
  it("offers the oldest waiting invitation once the person owns a workspace", () => {
    expect(invitationToOffer({ invitations: [acme, beta], ownsWorkspace: true, pathname: "/console/@me", putOff: none })).toBe(acme);
  });

  it("offers nothing to somebody who owns nothing: onboarding sends them to /invite", () => {
    expect(invitationToOffer({ invitations: [acme], ownsWorkspace: false, pathname: "/console", putOff: none })).toBeNull();
  });

  it("offers nothing while the list loads, or when it is empty", () => {
    expect(invitationToOffer({ invitations: undefined, ownsWorkspace: true, pathname: "/console", putOff: none })).toBeNull();
    expect(invitationToOffer({ invitations: [], ownsWorkspace: true, pathname: "/console", putOff: none })).toBeNull();
  });

  it("stays off the invitation and onboarding pages, which answer it themselves", () => {
    for (const pathname of ["/invite", "/invite/tok_acme", "/welcome"]) {
      expect(invitationToOffer({ invitations: [acme], ownsWorkspace: true, pathname, putOff: none })).toBeNull();
    }
  });

  it("moves on past one put off this visit, and stops when all are", () => {
    expect(invitationToOffer({ invitations: [acme, beta], ownsWorkspace: true, pathname: "/console", putOff: new Set(["tok_acme"]) })).toBe(beta);
    expect(invitationToOffer({ invitations: [acme, beta], ownsWorkspace: true, pathname: "/console", putOff: new Set(["tok_acme", "tok_beta"]) })).toBeNull();
  });
});

describe("invitationNoticeCopy", () => {
  it("names the workspace and what they can do there, never who invited them", () => {
    const copy = invitationNoticeCopy(acme);
    expect(copy.title).toBe("You've been invited to Acme");
    expect(copy.body).toBe("Join @acme-test to read and write its notes with your team. Your own workspace stays yours.");
    expect(`${copy.title} ${copy.body}`).not.toContain("sam");
    expect(invitationNoticeCopy(beta).body).toContain("to read its notes");
  });
});
