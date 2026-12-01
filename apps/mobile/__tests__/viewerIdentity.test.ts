import { describe, expect, test } from "@jest/globals";
import { ownPersonalContext, viewerIdentity } from "../features/console/identity";

/**
 * The signed-in identity is the viewer's, never the viewed context's.
 *
 * The reported bug: clicking into a shared context changed "the username at
 * the top, at the bottom, everywhere" — the avatar took the *selected* slug's
 * initial, and the account block took the first `kind === "personal"` context
 * in the list, which is somebody else's the moment one is shared with you.
 */

const own = { slug: "fixture-person-1", kind: "personal", role: "owner" };
const guestPersonal = { slug: "fixture-person-5", kind: "personal", role: "member" };
const guestShared = { slug: "public-worship", kind: "shared", role: "editor" };

describe("ownPersonalContext", () => {
  test("kind alone is not ownership", () => {
    // `fixture-person-5` is first and personal — the exact shape the old
    // `find(kind === "personal")` resolved to somebody else.
    expect(ownPersonalContext([guestPersonal, own])).toBe(own);
  });

  test("a shared workspace you own is not a personal context", () => {
    expect(ownPersonalContext([{ slug: "team", kind: "shared", role: "owner" }])).toBeNull();
  });

  test("an invited-only account owns nothing", () => {
    expect(ownPersonalContext([guestPersonal, guestShared])).toBeNull();
  });
});

describe("viewerIdentity", () => {
  test("an owner is their own handle, wherever the list puts it", () => {
    const identity = viewerIdentity({ contexts: [guestPersonal, guestShared, own] });
    expect(identity.name).toBe("@fixture-person-1");
    expect(identity.initial).toBe("F");
    // No per-account email address rides along with the name (Dev, 2026-12-01).
    expect(JSON.stringify(identity)).not.toContain("@context.lc");
  });

  test("an invited-only viewer is their email, never the viewed slug", () => {
    const identity = viewerIdentity({
      contexts: [guestPersonal, guestShared],
      email: "guest@example.com",
    });
    expect(identity.name).toBe("guest@example.com");
    expect(identity.initial).toBe("G");
  });

  test("nothing known yet is a neutral 'Signed in', not a borrowed name", () => {
    for (const email of [undefined, "", "   "]) {
      const identity = viewerIdentity({ contexts: [guestPersonal], email });
      expect(identity.name).toBe("Signed in");
      expect(identity.initial).toBe("?");
    }
  });

  test("the identity does not depend on which context is being viewed", () => {
    // Pure in, pure out: nothing about a selection is even an input. The
    // assertion is that the same list answers the same identity regardless of
    // order, which is the property the account block needs.
    const a = viewerIdentity({ contexts: [own, guestPersonal] });
    const b = viewerIdentity({ contexts: [guestPersonal, own] });
    expect(a).toEqual(b);
  });
});
