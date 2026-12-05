/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";

/**
 * A-01 and A-02, driven: an address becomes a code request, six digits become
 * a verification, and the two ways off the code screen do what they say. The
 * page opens on email (Dev2, 2026-11-04); the phone tests at the end take its
 * "Sign in with your phone instead" link first and drive that half.
 *
 * The OTP itself is `@convex-dev/auth`'s; what this proves is the screen's own
 * wiring — the calls it makes and the state it leaves behind.
 */

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const mockCalls: Array<Record<string, unknown>> = [];
const mockProviders: string[] = [];
// What `phoneSignIn.start` answers, and whether a texted code signs in.
let mockStart: { status: string; phone?: string; conversionId?: string } = { status: "sent", phone: "+15555550100" };
let mockSigningIn = true;
const mockStarted: Array<Record<string, unknown>> = [];
const mockRouter = { replace: jest.fn(), push: jest.fn() };
// The route's search params; a test sets `next` to arrive the way a link does.
const mockParams: Record<string, string> = {};

jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
}));

jest.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({
    signIn: async (provider: string, args: Record<string, unknown>) => {
      mockProviders.push(provider);
      mockCalls.push(args);
      return { signingIn: provider === "phone-verify" ? mockSigningIn : false };
    },
  }),
}));

// `waitlist.enter` decides whether the address goes on to a code. Each test
// sets the answer; `mockEntered` records what was asked.
let mockStatus: "admitted" | "joined" | "already" = "admitted";
const mockEntered: Array<Record<string, unknown>> = [];
const mockDescribed: Array<Record<string, unknown>> = [];
jest.mock("convex/react", () => ({
  useAction: () => async (args: Record<string, unknown>) => {
    mockStarted.push(args);
    return mockStart;
  },
  useMutation: () => async (args: Record<string, unknown>) => {
    if ("useFor" in args) {
      mockDescribed.push(args);
      return null;
    }
    mockEntered.push(args);
    return { status: mockStatus };
  },
}));

jest.mock("../features/auth/landing", () => ({
  landAfterSignIn: jest.fn(),
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { LoginScreen } from "../features/auth/LoginScreen";
import { codeDigits } from "../features/auth/CodeBoxes";
import { SignInPreview } from "../features/auth/SignInPreview";
import { landAfterSignIn } from "../features/auth/landing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(options: { phone?: boolean } = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  act(() => {
    root.render(createElement(LoginScreen));
  });
  // The country list is a modal, drawn outside the container.
  const byId = (id: string) =>
    (container.querySelector(`[data-testid="${id}"]`) ?? document.querySelector(`[data-testid="${id}"]`)) as HTMLElement | null;
  if (options.phone) {
    act(() => {
      byId("login-use-phone")!.click();
    });
  }
  const type = async (id: string, value: string) => {
    const input = byId(id) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const press = async (id: string) => {
    await act(async () => {
      byId(id)!.click();
    });
  };
  return {
    text: () => container.textContent ?? "",
    byId,
    type,
    press,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe("the code field", () => {
  test("keeps digits only, never more than six", () => {
    expect(codeDigits("392 418")).toBe("392418");
    expect(codeDigits("39-24-18-99")).toBe("392418");
    expect(codeDigits("abc")).toBe("");
  });
});

describe("signing in", () => {
  test("an address asks for a code, and the code screen says what the backend really sends", async () => {
    mockCalls.length = 0;
    mockEntered.length = 0;
    mockStatus = "admitted";
    const view = mount();
    expect(view.text()).not.toMatch(/invite only|waitlist/i);
    await view.type("login-email", "Seyi@Example.com ");
    await view.press("login-submit");
    // No landing page was drawn, so none is sent (`features/auth/landingPage.ts`); the first touch is, with no referrer.
    expect(mockEntered).toEqual([{ email: "seyi@example.com", source: "login", touch: { path: "/" } }]);
    expect(mockCalls).toEqual([{ email: "seyi@example.com" }]);
    // Six digits and ten minutes are `@supa-media/convex`'s, not ours to change.
    expect(view.text()).toContain("six-digit code");
    expect(view.text()).toContain("ten minutes");
    // What comes after the code depends on the account (a phone, a Gmail, a name, or straight in), so the code screen
    // promises none of them (Urkel's onboarding audit, 2026-12-01: it promised a name, and the next page asked for a
    // phone number).
    expect(view.text()).not.toMatch(/\bNext:/);
    expect(view.text()).not.toMatch(/pick the name/i);
    view.unmount();
  });

  test("the sixth digit verifies — a pasted code with spaces included", async () => {
    mockCalls.length = 0;
    const view = mount();
    await view.type("login-email", "seyi@example.com");
    await view.press("login-submit");
    await view.type("login-code", "392 41");
    expect(mockCalls).toHaveLength(1);
    await view.type("login-code", "392 418");
    expect(mockCalls[1]).toEqual({ email: "seyi@example.com", code: "392418" });
    view.unmount();
  });

  test("Resend asks again and says the old code is spent; Change email goes back", async () => {
    mockCalls.length = 0;
    const view = mount();
    await view.type("login-email", "seyi@example.com");
    await view.press("login-submit");
    await view.press("login-resend");
    expect(mockCalls).toEqual([{ email: "seyi@example.com" }, { email: "seyi@example.com" }]);
    expect(view.text()).toContain("The last one no longer works");
    await view.press("login-change-email");
    expect(view.byId("login-email")).not.toBeNull();
    view.unmount();
  });

  test("the CUJ test account asks for a mailed code like anyone, and is told one is on its way", async () => {
    // 2026-11-30: its own provider never mailed a code while this screen said
    // one was coming. It now takes the ordinary path, waitlist check included.
    mockCalls.length = 0;
    mockEntered.length = 0;
    mockProviders.length = 0;
    const view = mount();
    await view.type("login-email", "cuj@example.test");
    await view.press("login-submit");
    expect(mockEntered).toHaveLength(1);
    expect(mockProviders).toEqual(["email"]);
    expect(view.text()).toContain("We sent a six-digit code");
    view.unmount();
  });

  test("an account whose codes are not mailed is never told a code is on its way", async () => {
    mockCalls.length = 0;
    mockProviders.length = 0;
    const view = mount();
    await view.type("login-email", "connector-review@supa.media");
    await view.press("login-submit");
    expect(mockProviders).toEqual(["test-email-reviewer"]);
    expect(view.text()).toContain("aren't mailed");
    expect(view.text()).not.toContain("We sent");
    expect(view.text()).not.toContain("Check your email");
    await view.press("login-resend");
    expect(view.text()).not.toContain("on its way");
    expect(view.text()).toContain("No code was mailed");
    view.unmount();
  });

  test("the YC review address asks for a password, hidden, and signs in with it", async () => {
    mockCalls.length = 0;
    mockProviders.length = 0;
    mockEntered.length = 0;
    const view = mount();
    await view.type("login-email", "yc-review@supa.media");
    await view.press("login-submit");
    expect(mockEntered).toEqual([]);
    expect(mockCalls).toEqual([]);
    expect(view.text()).toContain("Enter your password.");
    const field = view.byId("login-password") as HTMLInputElement;
    expect(field.type).toBe("password");
    await view.type("login-password", "Abcdefghjk23456789Zz");
    await view.press("login-submit");
    expect(mockProviders).toEqual(["reviewer-password"]);
    expect(mockCalls).toEqual([{ email: "yc-review@supa.media", password: "Abcdefghjk23456789Zz" }]);
    // The stub answers not signing in for this provider, so the screen says so.
    expect(view.text()).toContain("That password didn't work");
    await view.press("login-change-email");
    expect(view.byId("login-email")).not.toBeNull();
    view.unmount();
  });

  // Sabotage: drop REVIEWER_EMAIL from `mayUsePassword` and the password half of this fails; route it through
  // `usesPassword` instead and the code half fails (Apple's reviewer would lose the issued code).
  test("the directory and App Store reviewer asks for its issued code, and offers its staff-set password beside it", async () => {
    mockCalls.length = 0;
    mockProviders.length = 0;
    mockEntered.length = 0;
    const view = mount();
    await view.type("login-email", "connector-review@supa.media");
    await view.press("login-submit");
    expect(mockEntered).toEqual([]);
    expect(mockProviders).toEqual(["test-email-reviewer"]);
    expect(view.byId("login-use-password")).not.toBeNull();
    await view.press("login-use-password");
    expect(view.text()).toContain("Enter your password.");
    expect((view.byId("login-password") as HTMLInputElement).type).toBe("password");
    await view.type("login-password", "Abcdefghjk23456789Zz");
    await view.press("login-submit");
    expect(mockProviders).toEqual(["test-email-reviewer", "reviewer-password"]);
    expect(mockCalls[1]).toEqual({ email: "connector-review@supa.media", password: "Abcdefghjk23456789Zz" });
    view.unmount();
  });

  test("the directory reviewers' sample address asks for a password straight away, with no code screen", async () => {
    mockCalls.length = 0;
    mockProviders.length = 0;
    mockEntered.length = 0;
    mockParams.next = "/authorize?request_id=abc123";
    try {
      const view = mount();
      await view.type("login-email", "directory-review@supa.media");
      await view.press("login-submit");
      expect(mockEntered).toEqual([]);
      expect(mockProviders).toEqual([]);
      expect(view.text()).toContain("Enter your password.");
      expect(view.text()).not.toContain("Check your email.");
      await view.type("login-password", "Abcdefghjk23456789Zz");
      await view.press("login-submit");
      expect(mockProviders).toEqual(["reviewer-password"]);
      expect(mockCalls).toEqual([{ email: "directory-review@supa.media", password: "Abcdefghjk23456789Zz" }]);
      view.unmount();
    } finally {
      delete mockParams.next;
    }
  });

  test("a customer's code step offers no password", async () => {
    mockStatus = "admitted";
    const view = mount();
    await view.type("login-email", "someone@example.com");
    await view.press("login-submit");
    expect(view.byId("login-use-password")).toBeNull();
    view.unmount();
  });

  test("Google's reviewer address asks for a password, hidden, and signs in with it", async () => {
    mockCalls.length = 0;
    mockProviders.length = 0;
    mockEntered.length = 0;
    const view = mount();
    await view.type("login-email", " Google-Review@Supa.Media ");
    await view.press("login-submit");
    expect(mockEntered).toEqual([]);
    expect(mockCalls).toEqual([]);
    expect(view.text()).toContain("Enter your password.");
    const field = view.byId("login-password") as HTMLInputElement;
    expect(field.type).toBe("password");
    await view.type("login-password", "Abcdefghjk23456789Zz");
    await view.press("login-submit");
    expect(mockProviders).toEqual(["reviewer-password"]);
    expect(mockCalls).toEqual([{ email: "google-review@supa.media", password: "Abcdefghjk23456789Zz" }]);
    expect(view.text()).toContain("That password didn't work");
    await view.press("login-change-email");
    expect(view.byId("login-email")).not.toBeNull();
    view.unmount();
  });

  test("the illustration never shows a code somebody could type", () => {
    // Rendered directly: on the screen it is only drawn on a wide window, and a
    // test that skipped itself when it was not drawn would check nothing.
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
    act(() => {
      root.render(createElement(SignInPreview, { kind: "email", email: "seyi@example.com" }));
    });
    expect(container.textContent).toContain("is your Context code");
    expect(container.textContent).not.toMatch(/\d{6}/);
    act(() => root.unmount());
    container.remove();
  });
});

/*
  Invite-only (2026-09-28): an address nobody has let in is put on the list
  right here, and never asks for a code.
*/
describe("somebody not let in yet", () => {
  test("joins the list in place, and can say what they'd use it for once", async () => {
    mockCalls.length = 0;
    mockDescribed.length = 0;
    mockStatus = "joined";
    const view = mount();
    await view.type("login-email", "jon@studio.test");
    await view.press("login-submit");
    expect(mockCalls).toEqual([]);
    expect(view.text()).toContain("You're on the list");
    expect(view.text()).toContain("jon@studio.test");
    await view.type("waitlist-use-for", "agency notes");
    await view.press("waitlist-use-for-send");
    expect(mockDescribed).toEqual([{ email: "jon@studio.test", useFor: "agency notes" }]);
    expect(view.byId("waitlist-use-for")).toBeNull();
    view.unmount();
  });

  test("is told they are already on the list, and can use another address", async () => {
    mockCalls.length = 0;
    mockStatus = "already";
    const view = mount();
    await view.type("login-email", "jon@studio.test");
    await view.press("login-submit");
    expect(mockCalls).toEqual([]);
    expect(view.text()).toContain("You're already on the list");
    await view.press("waitlist-change-email");
    expect(view.byId("login-email")).not.toBeNull();
    view.unmount();
  });
});

/*
  Board 8 of the phone redesign (2026-09-27): the button is the width of the
  form on a phone, and the line under it is in plain words. The old line spoke
  of "the control plane", which is our architecture, not the reader's concern.
*/
describe("the request screen on a phone", () => {
  function atWidth(width: number) {
    Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
    Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
  }

  test("says what happens in plain words", () => {
    atWidth(390);
    const view = mount();
    expect(view.text()).toContain("We'll email you a code to sign in or create your account.");
    expect(view.text()).not.toContain("control plane");
    // The phone check can be skipped (Dev2, 2026-10-29), so email never promises one is needed.
    expect(view.text()).not.toContain("You'll still need a phone number");
    view.unmount();
  });

  test("the send button is full width on a phone and sized to its label on a desktop", () => {
    atWidth(390);
    const phone = mount();
    expect(getComputedStyle(phone.byId("login-submit")!).alignSelf).toBe("stretch");
    phone.unmount();

    atWidth(1280);
    const desktop = mount();
    expect(getComputedStyle(desktop.byId("login-submit")!).alignSelf).toBe("flex-start");
    desktop.unmount();
    atWidth(0);
  });
});

describe("signing in with a phone", () => {
  test("the page opens on email, with the phone one link away", () => {
    const view = mount();
    expect(view.byId("login-email")).not.toBeNull();
    expect(view.byId("login-phone")).toBeNull();
    expect(view.byId("login-use-phone")).not.toBeNull();
    view.unmount();
  });

  test("the phone link swaps in the phone form; a held phone is texted, and the code signs in", async () => {
    mockCalls.length = 0;
    mockProviders.length = 0;
    mockStarted.length = 0;
    mockStart = { status: "sent", phone: "+15555550100" };
    mockSigningIn = true;
    (landAfterSignIn as jest.Mock).mockClear();
    const view = mount({ phone: true });
    expect(view.text()).toContain("Sign in or join");
    expect(view.text()).toContain("Use email instead");
    await view.type("login-phone", "+1 555 555 0100");
    await view.press("login-phone-send");
    expect(mockStarted).toEqual([{ phone: "+15555550100", touch: { path: "/" } }]);
    expect(view.text()).toContain("Check your texts");
    expect(view.text()).toContain("+15555550100");
    await view.type("login-phone-code", "392 418");
    expect(mockProviders).toEqual(["phone-verify"]);
    expect(mockCalls).toEqual([{ phone: "+15555550100", code: "392418" }]);
    expect(landAfterSignIn).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test("the number is typed without a country code: United States unless another is picked", async () => {
    mockStarted.length = 0;
    mockStart = { status: "sent", phone: "+12025550143" };
    const us = mount({ phone: true });
    expect(us.text()).toContain("+1");
    await us.type("login-phone", "(202) 555-0143");
    await us.press("login-phone-send");
    expect(mockStarted).toEqual([{ phone: "+12025550143", touch: { path: "/" } }]);
    us.unmount();

    mockStarted.length = 0;
    mockStart = { status: "sent", phone: "+447700900123" };
    const uk = mount({ phone: true });
    await uk.press("login-phone-country");
    await uk.type("login-phone-country-search", "united k");
    await uk.press("login-phone-country-GB");
    expect(uk.text()).toContain("+44");
    // The 0 dialled at home is dropped after the country code.
    await uk.type("login-phone", "07700 900123");
    await uk.press("login-phone-send");
    expect(mockStarted).toEqual([{ phone: "+447700900123", touch: { path: "/" } }]);
    uk.unmount();
  });

  test("a refused code says so and signs nobody in", async () => {
    mockStart = { status: "sent", phone: "+15555550100" };
    mockSigningIn = false;
    (landAfterSignIn as jest.Mock).mockClear();
    const view = mount({ phone: true });
    await view.type("login-phone", "+15555550100");
    await view.press("login-phone-send");
    await view.type("login-phone-code", "000000");
    expect(view.text()).toContain("That code didn't work");
    expect(landAfterSignIn).not.toHaveBeenCalled();
    view.unmount();
  });

  test("a number not let in yet joins the waitlist and is texted nothing", async () => {
    mockStart = { status: "joined", phone: "+15555550142" };
    mockCalls.length = 0;
    const view = mount({ phone: true });
    await view.type("login-phone", "+1 555 555 0142");
    await view.press("login-phone-send");
    expect(view.byId("login-phone-waitlist")).not.toBeNull();
    expect(view.text()).toContain("You're on the list.");
    expect(mockCalls).toEqual([]);
    await view.press("login-phone-change");
    expect(view.byId("login-phone")).not.toBeNull();
    view.unmount();
  });

  test("a number that joins counts as an ad sign-up, with the server's conversion id", async () => {
    const pixel = window as unknown as { twq?: unknown; fbq?: unknown };
    const events: unknown[][] = [];
    pixel.twq = (...args: unknown[]) => events.push(["x", ...args]);
    pixel.fbq = (...args: unknown[]) => events.push(["meta", ...args]);
    try {
      mockStart = { status: "joined", phone: "+15555550142", conversionId: "waitlist-abc" };
      const view = mount({ phone: true });
      await view.type("login-phone", "+1 555 555 0142");
      await view.press("login-phone-send");
      expect(events.map((event) => event[0])).toEqual(["x", "meta"]);
      expect(JSON.stringify(events)).toContain("waitlist-abc");
      view.unmount();
    } finally {
      delete pixel.twq;
      delete pixel.fbq;
    }
  });

  test("a number already on the list says so", async () => {
    mockStart = { status: "already", phone: "+15555550142" };
    const view = mount({ phone: true });
    await view.type("login-phone", "+1 555 555 0142");
    await view.press("login-phone-send");
    expect(view.byId("login-phone-waitlist")).not.toBeNull();
    await view.press("login-use-email");
    expect(view.byId("login-email")).not.toBeNull();
    view.unmount();
  });
});

/*
  A link to a note (2026-10-16, domain-shared notes): the sign-in says so, asks
  for an email straight away, and offers the phone as the way out. Nothing is
  looked up while signed out, so the page names no workspace, note or domain.
*/
describe("arriving from a shared note", () => {
  afterEach(() => {
    delete mockParams.next;
  });

  test("says someone shared a note, and opens on the email field", () => {
    mockParams.next = "/console/@seyi?note=3-resources%2Fsetlist.md";
    const view = mount();
    expect(view.text()).toContain("Someone shared a note with you");
    expect(view.text()).toContain("Sign in with your work email to open it.");
    expect(view.text()).toContain("If you don't have an account yet, we'll make one next.");
    expect(view.byId("login-email")).not.toBeNull();
    view.unmount();
  });

  test("names nothing it could only know by looking up", () => {
    mockParams.next = "/console/@public-worship?note=1-projects%2Fsunday-setlist.md";
    const view = mount();
    expect(view.text()).not.toContain("public-worship");
    expect(view.text()).not.toContain("Sunday setlist");
    expect(view.text()).not.toContain("publicworship");
    view.unmount();
  });

  test("offers the phone instead, and that switches to the phone form", async () => {
    mockParams.next = "/console/@seyi?note=3-resources%2Fsetlist.md";
    const view = mount();
    expect(view.byId("login-use-phone")?.textContent).toBe("Use my phone instead");
    await view.press("login-use-phone");
    expect(view.byId("login-email")).toBeNull();
    expect(view.byId("login-phone")).not.toBeNull();
    view.unmount();
  });

  test("an ordinary link opens on email without the shared-note words", () => {
    mockParams.next = "/console";
    const view = mount();
    expect(view.text()).not.toContain("Someone shared a note with you");
    expect(view.byId("login-email")).not.toBeNull();
    expect(view.byId("login-use-phone")?.textContent).toBe("Sign in with your phone instead");
    view.unmount();
  });
});
