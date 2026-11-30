import { describe, expect, test } from "@jest/globals";
import {
  NAME_MAX_LENGTH,
  canClaim,
  isPreviewable,
  nameConsequences,
  nameFeedback,
  nameStatus,
  normalizedName,
  rejectionFeedback,
  shouldCheckAvailability,
  statusFromRejection,
} from "../features/onboarding/name";

/**
 * The name field.
 *
 * Three failures that must not be one failure: a name you typed wrong, a name
 * that belongs to somebody else, and a name nobody will ever be given. The
 * reader's next move differs in each, so the status does too.
 */

const free = { available: true, normalized: "fixture-person-1" };

describe("what gets asked of the server", () => {
  test("a well-formed name is worth checking", () => {
    expect(shouldCheckAvailability("fixture-person-1")).toBe(true);
  });

  test("a half-typed name is not", () => {
    // `checkNameAvailable` requires auth and cannot be rate limited — it is a
    // query. Not firing it per keystroke is the whole mitigation.
    expect(shouldCheckAvailability("s")).toBe(false);
  });

  test("neither is a name with characters that can never be legal", () => {
    expect(shouldCheckAvailability("Ada Lovelace")).toBe(false);
    expect(shouldCheckAvailability("fixture-person-1_fixture-person-4")).toBe(false);
  });

  test("nor a reserved one — the local list is the same list", () => {
    expect(shouldCheckAvailability("support")).toBe(false);
  });
});

describe("normalisation", () => {
  test("lowercases and trims, and does not rewrite anything else", () => {
    // A name that is silently rewritten is not the name somebody chose, and
    // here it is an access path.
    expect(normalizedName("  Fixture-Person-1  ")).toBe("fixture-person-1");
    expect(normalizedName("My Notes")).toBe("my notes");
  });
});

describe("status", () => {
  test("an empty field says nothing at all", () => {
    expect(nameStatus("", undefined)).toEqual({ kind: "empty" });
    expect(nameFeedback(nameStatus("", undefined))).toBeNull();
  });

  test("too short is malformed, not taken", () => {
    expect(nameStatus("s", undefined)).toEqual({
      kind: "malformed",
      normalized: "s",
      reason: "too_short",
    });
  });

  test("too long is malformed", () => {
    const long = "a".repeat(NAME_MAX_LENGTH + 1);
    expect(nameStatus(long, undefined)).toMatchObject({
      kind: "malformed",
      reason: "too_long",
    });
  });

  test("bad characters are malformed", () => {
    expect(nameStatus("fixture person", undefined)).toMatchObject({
      kind: "malformed",
      reason: "invalid_characters",
    });
  });

  test("a stray hyphen on the end is its own message", () => {
    expect(nameStatus("fixture-person-1-", undefined)).toMatchObject({
      kind: "malformed",
      reason: "invalid_start_or_end",
    });
  });

  test("a reserved name is reserved, not malformed", () => {
    // `support` is well-formed. It is refused because it is a mailbox we have
    // to keep, which is a different thing to say than "you typed it wrong".
    expect(nameStatus("support", undefined)).toEqual({
      kind: "reserved",
      normalized: "support",
      reason: "reserved",
    });
  });

  test("the IDNA label form is reserved too", () => {
    expect(nameStatus("xn--80ak6aa92e", undefined)).toMatchObject({
      kind: "reserved",
      reason: "reserved_label_form",
    });
  });

  test("a well-formed name with no answer yet is checking", () => {
    expect(nameStatus("fixture-person-1", undefined)).toEqual({ kind: "checking", normalized: "fixture-person-1" });
  });

  test("the server saying yes is the only thing that makes a name claimable", () => {
    expect(nameStatus("fixture-person-1", free)).toEqual({ kind: "available", normalized: "fixture-person-1" });
    expect(canClaim(nameStatus("fixture-person-1", free))).toBe(true);
    expect(canClaim(nameStatus("fixture-person-1", undefined))).toBe(false);
  });

  test("taken comes back as taken", () => {
    const status = nameStatus("fixture-person-1", {
      available: false,
      normalized: "fixture-person-1",
      reason: "taken",
    });
    expect(status).toEqual({ kind: "taken", normalized: "fixture-person-1" });
    expect(canClaim(status)).toBe(false);
  });

  test("a reason the client does not recognise is treated as taken, not as free", () => {
    // Failing closed. A new rejection code arriving from a newer backend must
    // never render as a green tick.
    const status = nameStatus("fixture-person-1", {
      available: false,
      normalized: "fixture-person-1",
      reason: "some_future_rule",
    });
    expect(status.kind).toBe("taken");
    expect(canClaim(status)).toBe(false);
  });

  test("the server can still say reserved for a name the local list allows", () => {
    const status = nameStatus("brandnew", {
      available: false,
      normalized: "brandnew",
      reason: "reserved",
    });
    expect(status).toMatchObject({ kind: "reserved" });
  });
});

describe("what the field says", () => {
  test("each failure gets its own sentence", () => {
    const taken = nameFeedback(nameStatus("fixture-person-1", { available: false, normalized: "fixture-person-1", reason: "taken" }));
    const reserved = nameFeedback(nameStatus("support", undefined));
    const malformed = nameFeedback(nameStatus("fixture-person-1 fixture-person-4", undefined));

    expect(taken?.message).not.toBe(reserved?.message);
    expect(reserved?.message).not.toBe(malformed?.message);
    expect(taken?.tone).toBe("crit");
  });

  test("a free name is confirmed in the affirmative, with the @", () => {
    const feedback = nameFeedback(nameStatus("fixture-person-1", free));
    expect(feedback?.tone).toBe("ok");
    expect(feedback?.message).toContain("@fixture-person-1");
  });

  test("a taken name suggests what to do instead of just refusing", () => {
    const feedback = nameFeedback(
      nameStatus("fixture-person-1", { available: false, normalized: "fixture-person-1", reason: "taken" }),
    );
    expect(feedback?.message).toMatch(/try another/i);
  });

  test("checking is neutral, not an error", () => {
    expect(nameFeedback(nameStatus("fixture-person-1", undefined))).toEqual({
      tone: "neutral",
      message: "Checking…",
    });
  });
});

describe("what the name becomes", () => {
  test("the context, the path, and the mailbox", () => {
    expect(nameConsequences("fixture-person-1")).toEqual({
      context: "@fixture-person-1",
      path: "@fixture-person-1/1-projects/note.md",
      mailbox: "fixture-person-1@context.lc",
    });
  });

  test("an empty field still shows the shape, with a placeholder", () => {
    const shown = nameConsequences("");
    expect(shown.context).toBe("@yourname");
    expect(shown.mailbox).toBe("yourname@context.lc");
  });
});

describe("showing the name back as the thing it will become", () => {
  test("a well-formed name is previewed, including while the check is in flight", () => {
    // The panel filling in as you type is the point of the panel.
    expect(isPreviewable(nameStatus("fixture-person-1", undefined))).toBe(true);
    expect(isPreviewable(nameStatus("fixture-person-1", free))).toBe(true);
  });

  test("a malformed name is not, because the address it implies cannot exist", () => {
    // "Ada Lovelace" normalized rendered `fixture-person-1 fixture-person-4@context.lc` as a live
    // capture address, directly beside the error saying that is not a name.
    const status = nameStatus("Ada Lovelace", undefined);
    expect(status.kind).toBe("malformed");
    expect(isPreviewable(status)).toBe(false);
  });

  test("a taken or reserved name is not previewed either — that address is not theirs", () => {
    expect(
      isPreviewable(nameStatus("fixture-person-1", { available: false, normalized: "fixture-person-1", reason: "taken" })),
    ).toBe(false);
    expect(
      isPreviewable(
        nameStatus("support", { available: false, normalized: "support", reason: "reserved" }),
      ),
    ).toBe(false);
  });

  test("an empty field is not previewed, so the placeholder shows", () => {
    expect(isPreviewable(nameStatus("", undefined))).toBe(false);
  });
});

describe("a claim the server refused", () => {
  test("a reserved name is told it is reserved, not that it just went", () => {
    // `createWorkspace` throws NAME_UNAVAILABLE for every refusal. Reading only
    // the code told somebody typing @postmaster that it had been claimed while
    // they were typing — a name nobody has ever held and nobody ever can.
    const feedback = rejectionFeedback("reserved", "postmaster");
    expect(feedback.tone).toBe("crit");
    expect(feedback.message).toMatch(/reserved/i);
    expect(feedback.message).not.toMatch(/while you were typing/i);
  });

  test("a malformed name gets the shape rule it broke", () => {
    expect(rejectionFeedback("too_long", "x".repeat(40)).message).toMatch(/at most/i);
    expect(rejectionFeedback("invalid_characters", "no spaces").message).toMatch(
      /lowercase letters/i,
    );
  });

  test("a genuinely taken name is the one refusal that is about a race", () => {
    expect(rejectionFeedback("taken", "fixture-person-1").message).toMatch(/first come, first served/i);
  });

  test("the refusal lands in the same states the live check produces", () => {
    // So there is one set of sentences, not two that can drift.
    expect(statusFromRejection("taken", "fixture-person-1")).toEqual({ kind: "taken", normalized: "fixture-person-1" });
    expect(statusFromRejection("reserved", "support")).toEqual({
      kind: "reserved",
      normalized: "support",
      reason: "reserved",
    });
    expect(statusFromRejection("invalid_characters", "no spaces")).toEqual({
      kind: "malformed",
      normalized: "no spaces",
      reason: "invalid_characters",
    });
  });
});
