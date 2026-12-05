import { describe, expect, test } from "@jest/globals";
import { contextMenuItems } from "../features/console/contextMenu";
import { contextTone, contextToneFor } from "../features/console/format";
import { defaultContext, landingHref } from "../features/console/nav";
import { pinnedContext, railGroup } from "../features/console/rail";
import { stripOrder } from "../features/console/strip";
import type { ConsoleContext } from "../features/console/types";
import {
  needsOnboarding,
  offerOwnContext,
  ownedContexts,
  standingFrom,
} from "../features/onboarding/route";

/**
 * THE PINNED CONTEXT, on the surfaces that draw it — `@context-lc`, which the
 * control plane puts in every account's list whether or not they were invited.
 *
 * Every rule here exists because a row that is in the list and is *not this
 * person's* breaks something that was correct while every row was theirs. The
 * file is grouped by what breaks, not by which module holds the fix, because
 * two of these are the same mistake in two places.
 *
 * ## The one that is not cosmetic
 *
 * `needsOnboarding` asks "is there anything here for you" by counting
 * `listMyWorkspaces`. The moment the control plane started appending a row for
 * everybody, that count was never zero — so a brand-new account rendered the
 * console instead of redirecting to `/welcome`, never claimed a name, never
 * connected a bucket, and had no route to either. Somewhere to read our docs is
 * not somewhere to go instead of onboarding, and the first block below is that
 * claim under test from both ends.
 *
 * ## The two that are ordering
 *
 * The rail separates the pinned row with a hairline above it and the strip with
 * a divider before it, and both of those are *positional* claims: "everything
 * after this is different" is only true while exactly one row follows. So both
 * orderings pin it last rather than trusting the order the control plane sent,
 * and both are tested against a list that arrives in the wrong order on purpose.
 *
 * ## The two that are "a control that would fail"
 *
 * Landing in it, and the menu on it. Neither is tidiness: `defaultContext`'s
 * fallback picks the first row for somebody who owns nothing, which is exactly
 * the person the pin is most visible to; and three of the four menu items are
 * backed by queries that answer `WORKSPACE_NOT_FOUND` for a pinned reader.
 */

/** A console row. `pinned` is the only field most of these tests vary. */
function context(over: Partial<ConsoleContext> & { slug: string }): ConsoleContext {
  return {
    id: over.slug,
    displayName: over.slug,
    role: "owner",
    kind: "personal",
    status: "ok",
    ...over,
  };
}

/** The pinned row as the control plane sends it: shared, member, flagged. */
const PINNED = context({
  slug: "context-lc",
  kind: "shared",
  role: "member",
  pinned: true,
});

/* -------------------------------------------------------------------------- */
/*                onboarding: the pin is not a context you have                */
/* -------------------------------------------------------------------------- */

describe("onboarding does not count the pinned context", () => {
  test("an account with only the pin is standing on nothing", () => {
    expect(standingFrom([{ kind: "shared", role: "member", pinned: true }], [])).toEqual(
      { owned: 0, reachable: 0, invitations: 0 },
    );
  });

  test("so it is sent to /welcome rather than into the console", () => {
    const standing = standingFrom(
      [{ kind: "shared", role: "member", pinned: true }],
      [],
    );
    expect(needsOnboarding({ standing, pathname: "/console" })).toEqual({
      action: "redirect",
      href: "/welcome",
    });
  });

  test("a pending invitation still wins over the pin", () => {
    // The pin must not make an invitee look settled either: they have nothing,
    // and the invitation is the reason they opened the app.
    const standing = standingFrom(
      [{ kind: "shared", role: "member", pinned: true }],
      [{}],
    );
    expect(needsOnboarding({ standing, pathname: "/console" })).toEqual({
      action: "redirect",
      href: "/invite",
    });
  });

  test("a real context alongside the pin is still a reason to render", () => {
    const standing = standingFrom(
      [
        { kind: "personal", role: "owner" },
        { kind: "shared", role: "member", pinned: true },
      ],
      [],
    );
    expect(standing).toEqual({ owned: 1, reachable: 1, invitations: 0 });
    expect(needsOnboarding({ standing, pathname: "/console" })).toEqual({
      action: "render",
    });
  });

  /**
   * The failure path this module already had, now with a pinned row in it.
   *
   * When the invitation query has not answered, `standingFrom` waits — unless
   * the person can reach nothing, in which case it answers rather than leaving
   * them in an empty console forever. A pinned row made "can reach nothing"
   * false, which turned that escape hatch off for exactly the account it was
   * written for.
   */
  test("the invitation query failing does not strand a fresh account", () => {
    expect(
      standingFrom([{ kind: "shared", role: "member", pinned: true }], undefined),
    ).toEqual({ owned: 0, reachable: 0, invitations: 0 });
  });

  test("the pin is not a context you own", () => {
    expect(ownedContexts([{ kind: "shared", role: "member", pinned: true }])).toBe(0);
  });

  test("so the console still offers to make them one", () => {
    expect(
      offerOwnContext({
        contexts: [{ kind: "shared", role: "member", pinned: true }],
        loading: false,
      }),
    ).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/*                         the rail: last, under a rule                        */
/* -------------------------------------------------------------------------- */

describe("the rail draws the pinned context apart", () => {
  const own = context({ slug: "tess" });
  const shared = context({ slug: "acme", kind: "shared", role: "editor" });

  test("it is last, whatever order it arrived in", () => {
    const group = railGroup({
      // Deliberately first, which is where a `createdAt` sort would put it: the
      // workspace is older than almost every account that will see it.
      contexts: [PINNED, shared, own],
      claimable: false,
    });
    expect(group.contexts.map((c) => c.slug)).toEqual(["tess", "acme", "context-lc"]);
  });

  test("the person's own workspace still leads", () => {
    const group = railGroup({ contexts: [shared, PINNED, own], claimable: false });
    expect(group.contexts[0]!.slug).toBe("tess");
  });

  test("the order in between is still the control plane's", () => {
    const other = context({ slug: "publicworship", kind: "shared", role: "member" });
    const group = railGroup({
      contexts: [shared, other, PINNED, own],
      claimable: false,
    });
    expect(group.contexts.map((c) => c.slug)).toEqual([
      "tess",
      "acme",
      "publicworship",
      "context-lc",
    ]);
  });

  test("the group names it, so the rail need not re-find it", () => {
    expect(railGroup({ contexts: [own, PINNED], claimable: false }).pinned).toBe(PINNED);
    expect(railGroup({ contexts: [own], claimable: false }).pinned).toBeNull();
  });

  test("it is found by the flag and never by the name", () => {
    // A row with the same slug and no flag is an ordinary context — somebody
    // who really is a member of it, whose real role the control plane sent.
    const asMember = context({
      slug: "context-lc",
      kind: "shared",
      role: "editor",
    });
    expect(pinnedContext([own, asMember])).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/*                        the strip: last, after a divider                     */
/* -------------------------------------------------------------------------- */

describe("the phone strip keeps the pinned pill last", () => {
  const own = context({ slug: "tess" });
  const shared = context({ slug: "acme", kind: "shared", role: "editor" });

  test("recency does not move it", () => {
    // The strongest case: it is the most recently visited context, so every
    // other rule in `stripOrder` wants it first.
    const ordered = stripOrder([own, shared, PINNED], null, [
      { slug: "context-lc" },
      { slug: "acme" },
    ]);
    expect(ordered.map((c) => c.slug)).toEqual(["acme", "tess", "context-lc"]);
  });

  test("the divider has exactly one pill after it", () => {
    const ordered = stripOrder([PINNED, own, shared], null, []);
    // The divider is drawn immediately before the flagged pill, so this is the
    // property that makes it mean "everything after this is different".
    expect(ordered.findIndex((c) => c.pinned === true)).toBe(ordered.length - 1);
  });

  test("a strip with no pinned context is untouched", () => {
    const ordered = stripOrder([own, shared], null, [{ slug: "acme" }]);
    expect(ordered.map((c) => c.slug)).toEqual(["acme", "tess"]);
  });

  test("the context being read is still drawn in the breadcrumb, not here", () => {
    const ordered = stripOrder([own, PINNED], "context-lc", []);
    expect(ordered.map((c) => c.slug)).toEqual(["tess"]);
  });
});

/* -------------------------------------------------------------------------- */
/*                   the status pip: silence is not an alarm                   */
/* -------------------------------------------------------------------------- */

describe("the pinned context's status pip", () => {
  test("is neutral, because nothing was asked", () => {
    expect(contextToneFor({ storageStatus: undefined, pinned: true })).toBe("neutral");
  });

  /**
   * The bug this function exists to prevent, kept as a test of the *other*
   * function so the difference between them cannot quietly close up.
   *
   * `contextTone(undefined)` is `warn` and is right to be: for a context you
   * are in, the console did subscribe, so no answer means no binding. The
   * pinned context has no subscription at all, and feeding that silence to the
   * same rule drew a permanent amber alarm about somebody else's bucket on
   * every account's rail — the one direction a status light must never fail in.
   */
  test("an unanswered binding on a context you are in is still a warning", () => {
    expect(contextTone(undefined)).toBe("warn");
    expect(contextToneFor({ storageStatus: undefined })).toBe("warn");
  });

  test("a real member of that workspace still sees its real status", () => {
    // No flag, so nothing is overridden: somebody who really is a member has a
    // binding subscription and is owed the truth from it.
    expect(contextToneFor({ storageStatus: "error" })).toBe("crit");
    expect(contextToneFor({ storageStatus: "connected" })).toBe("ok");
  });

  test("the flag never upgrades a pip, only silences it", () => {
    // Belt and braces on the direction of the override: if the pinned context
    // ever did gain a subscription, this must not hide a real error.
    expect(contextToneFor({ storageStatus: "connected", pinned: true })).toBe("neutral");
  });
});

/* -------------------------------------------------------------------------- */
/*                     landing: never into somebody else's docs                */
/* -------------------------------------------------------------------------- */

describe("nobody lands in the pinned context", () => {
  test("not even somebody who owns nothing else", () => {
    // The fallback's own case, and the one the pin broke: `?? contexts[0]`
    // exists for a person with no owned context, which is precisely who signs
    // in with the pin as their only row.
    expect(defaultContext([{ role: "member", pinned: true }])).toBeNull();
  });

  test("a context they own still wins", () => {
    expect(
      defaultContext([
        { role: "member", pinned: true },
        { role: "owner" },
      ]),
    ).toEqual({ role: "owner" });
  });

  test("and so does one they were merely invited into", () => {
    expect(
      defaultContext([
        { role: "member", pinned: true },
        { role: "member" },
      ]),
    ).toEqual({ role: "member" });
  });

  test("/console does not redirect into it", () => {
    expect(landingHref([{ slug: "context-lc", role: "member", pinned: true }])).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/*                          the menu: Open, and nothing                        */
/* -------------------------------------------------------------------------- */

describe("the pinned context's menu", () => {
  test("offers Open and nothing else", () => {
    expect(contextMenuItems("context-lc", { pinned: true }).map((i) => i.key)).toEqual([
      "open",
    ]);
  });

  test("Leave is gone even though the role would otherwise offer it", () => {
    // `canLeave` is true for any non-owner, and a pinned row is `member` — so
    // this is the combination the flag exists to break, not a case it never
    // meets.
    expect(
      contextMenuItems("context-lc", { pinned: true, canLeave: true }).map((i) => i.key),
    ).toEqual(["open"]);
  });

  /**
   * The control case: whatever the pinned flag takes away, it takes away from
   * *this*, so this list has to be the ordinary menu and nothing else.
   *
   * It said `["open", "settings", "sharing", "leave"]` when it landed, and
   * `main` was red between that merge and this line: a change took "Manage
   * sharing…" off the context menu in parallel — it pointed at the app-level
   * Connections pane, so it led *out* of the context you had just right-clicked
   * — and this file was written against the menu as it stood an hour earlier.
   * Two correct changes, one stale expectation. `contextMenu.ts` is the side
   * that decided; this follows it.
   */
  test("an ordinary context somebody is a member of is unchanged", () => {
    /*
      `sharing` was in this list and is not in the menu: one change added this test
      against the menu as it was, another took **Manage sharing…** off it, and the
      two landed without either one seeing the other — so `main` went red on an
      expectation that had been correct an hour earlier.

      The source is the side that is right. `contextMenu.ts` carries the whole
      argument for dropping the row: it sent people *out* of the context they
      had just right-clicked, to answer a question that context's own Settings →
      People now answers. This is the assertion catching up, not the menu
      changing.
    */
    expect(contextMenuItems("acme", { canLeave: true }).map((i) => i.key)).toEqual([
      "open",
      "settings",
      "leave",
    ]);
  });
});
