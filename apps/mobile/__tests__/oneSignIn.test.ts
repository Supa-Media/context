/**
 * @jest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

/**
 * Sign-in step 3, the screens: `/login` is today's screen until `oneSignIn.settings` says on, and then the sketch
 * (welcome, code, name, land). `/login/google` runs the step `googleState` names. The providers are
 * `@convex-dev/auth`'s; what is proven here is each screen's own wiring.
 */

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const mockRouter = { replace: jest.fn(), push: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
}));

const mockSignIns: Array<{ provider: string; args: Record<string, unknown> }> = [];
jest.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({
    signIn: async (provider: string, args: Record<string, unknown>) => {
      mockSignIns.push({ provider, args });
      // 000000 is the wrong code everywhere.
      if (args.code === "000000" || args.emailCode === "000000") return { signingIn: false };
      return { signingIn: "code" in args || "emailCode" in args || provider === "google" };
    },
  }),
}));

// Each query answers from this table, by its function name; a skipped query answers undefined.
const mockAnswers = new Map<string, unknown>();
let mockAuthenticated = false;
const mockMutations: Array<{ name: string; args: Record<string, unknown> }> = [];
jest.mock("convex/react", () => {
  const { getFunctionName } = jest.requireActual<typeof import("convex/server")>("convex/server");
  return {
    useConvexAuth: () => ({ isLoading: false, isAuthenticated: mockAuthenticated }),
    useQuery: (reference: never, args: unknown) => (args === "skip" ? undefined : mockAnswers.get(getFunctionName(reference))),
    useQueries: (spec: Record<string, { query: never }>) =>
      Object.fromEntries(Object.entries(spec).map(([key, { query }]) => [key, mockAnswers.get(getFunctionName(query))])),
    useAction: () => async () => ({ status: "sent", phone: "+15555550100" }),
    useMutation: (reference: never) => async (args: Record<string, unknown>) => {
      const name = getFunctionName(reference);
      mockMutations.push({ name, args });
      return name === "functions/oneSignIn:attachGoogle" ? { status: "attached" } : { status: "admitted" };
    },
  };
});

jest.mock("../features/auth/landing", () => ({ landAfterSignIn: jest.fn() }));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { LoginGate } from "../features/auth/oneSignIn/LoginGate";
import { GoogleSignInScreen } from "../features/auth/oneSignIn/GoogleSignInScreen";
import { NOT_A_CONTACT } from "../features/auth/oneSignIn/OneSignInScreen";
import { CHECKING, CodeStep } from "../features/auth/oneSignIn/CodeStep";
import { CODE_FAILED } from "../features/auth/useEmailSignIn";
import { NAME_EMPTY } from "../features/auth/oneSignIn/NameStep";
import { makeOneSignInStyles } from "../features/auth/oneSignIn/OneSignInFrame";
import { darkColors, lightColors } from "../features/design/tokens/colors";
import { contactShape, phoneForDisplay, phoneFromTyped } from "../features/auth/oneSignIn/contactShape";
import { ONE_SIGN_IN_HOME, oneSignInNext } from "../features/auth/oneSignIn/destination";
import { googleStep, REFUSED_COPY } from "../features/auth/oneSignIn/googleStep";
import { GOOGLE_KEY_STORAGE, convexSiteUrl, googleStartUrl } from "../features/auth/oneSignIn/googleStart";
import { ISSUED_CODE_NOT_MAILED, ISSUED_CODE_NOT_RESENT, REVIEWER_EMAIL } from "../features/auth/email";
import { landAfterSignIn } from "../features/auth/landing";
import { GoogleSignInCard } from "../features/console/settings/panels/GoogleSignInCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SETTINGS = "functions/oneSignIn:settings";
const GOOGLE_STATE = "functions/oneSignIn:googleState";
const WORKSPACES = "functions/workspaces:listMyWorkspaces";
const AVAILABLE = "functions/names:checkNameAvailable";
/** An account that already owns its personal workspace, so it has its @handle. */
const HAS_HANDLE = [{ workspaceId: "ws_1", slug: "nora", kind: "personal", role: "owner" }];

function mount(element: Parameters<typeof createElement>[0]) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  act(() => {
    root.render(createElement(element as never));
  });
  const byId = (id: string) =>
    (container.querySelector(`[data-testid="${id}"]`) ?? document.querySelector(`[data-testid="${id}"]`)) as HTMLElement | null;
  return {
    text: () => container.textContent ?? "",
    byId,
    rerender: () => act(() => root.render(createElement(element as never))),
    type: async (id: string, value: string) => {
      const input = byId(id) as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    press: async (id: string) => {
      await act(async () => {
        byId(id)!.click();
      });
    },
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

beforeEach(() => {
  mockAnswers.clear();
  mockParams = {};
  mockSignIns.length = 0;
  mockMutations.length = 0;
  mockAuthenticated = false;
  (landAfterSignIn as jest.Mock).mockClear();
  sessionStorage.clear();
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("/login behind the flag", () => {
  test("flag off draws exactly today's login screen", () => {
    mockAnswers.set(SETTINGS, { on: false, google: false });
    const view = mount(LoginGate);
    expect(view.byId("login-email")).not.toBeNull();
    expect(view.text()).toContain("Notes for your team and your AI tools");
    expect(view.text()).toContain("Sign in with your phone instead");
    expect(view.byId("one-sign-in-welcome")).toBeNull();
    expect(view.text()).not.toMatch(/Welcome to/);
  });

  test("nothing is drawn until the flag is known", () => {
    const view = mount(LoginGate);
    expect(view.byId("login-waiting")).not.toBeNull();
    expect(view.byId("login-email")).toBeNull();
  });

  test("flag on: the sketch, titled for Context, with no subtitle", () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    const view = mount(LoginGate);
    expect(view.byId("one-sign-in-welcome")).not.toBeNull();
    expect(view.byId("login-email")).toBeNull();
    const heading = view.byId("one-sign-in-welcome")!.querySelector('[role="heading"]');
    expect(heading?.textContent).toBe("Welcome to Context");
    expect(view.byId("login-contact")?.getAttribute("placeholder")).toBe("Phone or email");
  });

  test("from=tex says Welcome to Tex", () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    mockParams = { from: "tex" };
    const view = mount(LoginGate);
    expect(view.byId("one-sign-in-welcome")!.querySelector('[role="heading"]')?.textContent).toBe("Welcome to Tex");
  });

  test("Google is offered only when the server says it is set up (and on the web)", () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    const off = mount(LoginGate);
    expect(off.byId("one-sign-in-google")).toBeNull();
    off.unmount();
    mockAnswers.set(SETTINGS, { on: true, google: true });
    const on = mount(LoginGate);
    expect(on.byId("one-sign-in-google")).not.toBeNull();
  });
});

describe("the sketch's look (Sayo, 2026-12-09: \"light mode looks terrible, whats with his eyes\")", () => {
  test("Tex's mark wears the sketch's face: ink pupils centred in the #", () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    const view = mount(LoginGate);
    const face = view.byId("one-sign-in-mark-googly");
    expect(face).not.toBeNull();
    const pupils = [...face!.querySelectorAll("circle")].map((c) => c.getAttribute("fill"));
    expect(pupils).toEqual(["#1A1714", "#1A1714"]);
  });

  test("the page is the app's own page colour in both palettes, not the bare ground (Dev, 2026-12-24)", () => {
    for (const palette of [lightColors, darkColors]) {
      expect(makeOneSignInStyles(palette).ground.backgroundColor).toBe(palette.noteSheet);
    }
  });

  test("no label row over the field: its name is its placeholder, as the sketch draws it", () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    const view = mount(LoginGate);
    expect(view.byId("login-contact-label")).toBeNull();
    expect(view.text()).not.toMatch(/PHONE OR EMAIL|Phone or email/);
  });

  test("Continue is never a faded button: pressed with nothing typed, it says what to type", async () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    const view = mount(LoginGate);
    expect(view.byId("login-submit")?.getAttribute("aria-disabled")).not.toBe("true");
    await view.press("login-submit");
    expect(view.text()).toContain(NOT_A_CONTACT);
    expect(mockSignIns).toEqual([]);
  });

  test("the code step's links carry no underline at rest", async () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    const view = mount(LoginGate);
    await view.type("login-contact", "nora@example.com");
    await view.press("login-submit");
    for (const id of ["login-resend", "login-change"]) {
      const link = view.byId(id)!;
      expect(getComputedStyle(link).textDecorationLine || getComputedStyle(link).textDecoration).not.toMatch(/underline/);
    }
  });

  test("the name step asks in words when Continue is pressed empty", async () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    mockAnswers.set(WORKSPACES, []);
    const view = mount(LoginGate);
    await view.type("login-contact", "nora@example.com");
    await view.press("login-submit");
    mockAuthenticated = true;
    await view.type("login-code", "123456");
    expect(view.byId("one-sign-in-name-field")?.getAttribute("placeholder")).toBe("@yourname");
    await view.press("one-sign-in-name-submit");
    expect(view.text()).toContain(NAME_EMPTY);
    expect(mockMutations.filter((m) => m.name === "functions/workspaces:createWorkspace")).toEqual([]);
  });
});

describe("what today's page says is kept (Dev, 2026-12-24)", () => {
  const NOTE = "/console/@harbor?note=plans%2Froadmap.md";

  test("a link to a shared note says so, and which email opens it; any other next does not", () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    mockParams = { next: NOTE };
    const shared = mount(LoginGate);
    expect(shared.text()).toContain("Someone shared a note with you");
    expect(shared.text()).toContain("Sign in with your work email to open it.");
    expect(shared.text()).not.toContain("Welcome to");
    shared.unmount();
    mockParams = { next: "/console" };
    const plain = mount(LoginGate);
    expect(plain.text()).toContain("Welcome to Context");
    expect(plain.byId("one-sign-in-shared-note")).toBeNull();
  });

  test("an account whose codes staff issue is never told a code was sent, first time or again", async () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    const view = mount(LoginGate);
    await view.type("login-contact", REVIEWER_EMAIL);
    await view.press("login-submit");
    expect(view.text()).toContain("Enter your code");
    expect(view.text()).toContain(ISSUED_CODE_NOT_MAILED);
    expect(view.text()).not.toMatch(/We sent|Check your email/);
    await view.press("login-resend");
    expect(view.text()).toContain(ISSUED_CODE_NOT_RESENT);
    expect(view.text()).not.toContain("on its way");
  });

  test("an account that may use a password can, and can go back; nobody else is offered one", async () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    const view = mount(LoginGate);
    await view.type("login-contact", REVIEWER_EMAIL);
    await view.press("login-submit");
    await view.press("login-use-password");
    expect(view.byId("login-password")).not.toBeNull();
    await view.press("login-change");
    expect(view.byId("one-sign-in-welcome")).not.toBeNull();
    view.unmount();
    const other = mount(LoginGate);
    await other.type("login-contact", "nora@example.com");
    await other.press("login-submit");
    expect(other.byId("one-sign-in-code")).not.toBeNull();
    expect(other.byId("login-use-password")).toBeNull();
  });
});

describe("a code that is refused, or slow (design review, 2026-12-24)", () => {
  test("a wrong mailed code reddens and empties the boxes, so the next six digits are tried", async () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    const view = mount(LoginGate);
    await view.type("login-contact", "nora@example.com");
    await view.press("login-submit");
    await view.type("login-code", "000000");
    const boxes = () => view.byId("login-code") as HTMLInputElement;
    expect(boxes().getAttribute("aria-invalid")).toBe("true");
    expect(boxes().value).toBe("");
    expect(view.text()).toContain(CODE_FAILED);
    await view.type("login-code", "123456");
    expect(mockSignIns.filter((s) => "code" in s.args).map((s) => s.args.code)).toEqual(["000000", "123456"]);
  });

  test("a code that takes over a second says it is being checked; a failed resend reddens nothing", async () => {
    const flow = { code: "", setCode: () => {}, error: null as string | null, resent: false, verify: async () => {} };
    const props = { to: "nora@example.com", where: "email" as const, flow, busy: false, onResend: () => {}, onChange: () => {} };
    let current: Record<string, unknown> = props;
    const view = mount(() => createElement(CodeStep, current as never));
    const show = (next: Record<string, unknown>) => {
      current = next;
      view.rerender();
    };
    await view.type("login-code", "123456");
    // Only the timers: React's own queue stays real, or `act` never drains.
    jest.useFakeTimers({ doNotFake: ["queueMicrotask", "setImmediate", "nextTick", "performance"] });
    try {
      show({ ...props, busy: true });
      expect(view.byId("one-sign-in-checking")).toBeNull();
      act(() => {
        jest.advanceTimersByTime(1100);
      });
      expect(view.text()).toContain(CHECKING);
      show(props);
      expect(view.byId("one-sign-in-checking")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
    await view.press("login-resend");
    show({ ...props, flow: { ...flow, error: "Too many codes" } });
    expect(view.byId("login-code")!.getAttribute("aria-invalid")).not.toBe("true");
  });
});

describe("the one field's shape", () => {
  test("an address is email, a number is phone, anything else is neither", () => {
    expect(contactShape("nora@example.com")).toBe("email");
    expect(contactShape(" Nora@Example.com ")).toBe("email");
    expect(contactShape("(555) 555-0100")).toBe("phone");
    expect(contactShape("+44 20 7946 0958")).toBe("phone");
    expect(contactShape("nora")).toBe("unknown");
    expect(contactShape("555")).toBe("unknown");
    expect(contactShape("nora@")).toBe("unknown");
    expect(phoneFromTyped("(555) 555-0100")).toBe("+15555550100");
    expect(phoneForDisplay("+15555550100")).toBe("(555) 555-0100");
    expect(phoneForDisplay("+442079460958")).toBe("+442079460958");
  });

  test("an address runs the email flow and a number the phone flow", async () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    const email = mount(LoginGate);
    await email.type("login-contact", "nora@example.com");
    await email.press("login-submit");
    expect(mockSignIns).toEqual([{ provider: "email", args: { email: "nora@example.com" } }]);
    expect(email.text()).toContain("Check your email");
    email.unmount();

    mockSignIns.length = 0;
    const phone = mount(LoginGate);
    await phone.type("login-contact", "(555) 555-0100");
    await phone.press("login-submit");
    expect(mockSignIns).toEqual([]);
    expect(phone.text()).toContain("Check your texts");
  });
});

describe("where it lands", () => {
  test("no next lands on /tex; an explicit next is unchanged", () => {
    expect(oneSignInNext(undefined)).toBe("/tex");
    expect(oneSignInNext("")).toBe(ONE_SIGN_IN_HOME);
    expect(oneSignInNext("/authorize?request_id=abc")).toBe("/authorize?request_id=abc");
    expect(oneSignInNext("https://evil.example")).toBe("/console");
  });

  test("a code that signs in, for an account with a name, lands on /tex", async () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    mockAnswers.set(WORKSPACES, HAS_HANDLE);
    const view = mount(LoginGate);
    await view.type("login-contact", "nora@example.com");
    await view.press("login-submit");
    mockAuthenticated = true;
    await view.type("login-code", "123456");
    expect(landAfterSignIn).toHaveBeenCalledTimes(1);
    expect((landAfterSignIn as jest.Mock).mock.calls[0]![0]).toBe("/tex");
  });

  test("an account with no @handle picks one first, through the first run's own check and claim", async () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    mockAnswers.set(WORKSPACES, []);
    mockParams = { next: "/authorize?request_id=abc" };
    const view = mount(LoginGate);
    await view.type("login-contact", "nora@example.com");
    await view.press("login-submit");
    mockAuthenticated = true;
    await view.type("login-code", "123456");
    expect(view.byId("one-sign-in-name")).not.toBeNull();
    expect(view.text()).toContain("Pick your name");
    expect(view.text()).toContain("Your notes live under it. You can change it later.");
    expect(landAfterSignIn).not.toHaveBeenCalled();
    // Taken: said in the first run's words, and nothing is claimed.
    mockAnswers.set(AVAILABLE, { available: false, reason: "taken" });
    await view.type("one-sign-in-name-field", "@nora");
    expect(view.text()).toContain("Somebody already has @nora");
    await view.press("one-sign-in-name-submit");
    expect(mockMutations.filter((m) => m.name === "functions/workspaces:createWorkspace")).toEqual([]);
    // Free: the @ people type out of habit is dropped, and the personal workspace is made under the handle.
    mockAnswers.set(AVAILABLE, { available: true });
    await view.type("one-sign-in-name-field", "@nora-q");
    expect(view.text()).toContain("@nora-q is free");
    await view.press("one-sign-in-name-submit");
    expect(mockMutations.find((m) => m.name === "functions/workspaces:createWorkspace")?.args).toEqual({
      slug: "nora-q",
      displayName: "nora-q",
      kind: "personal",
    });
    // The new workspace has nowhere to keep notes: the first run's storage step comes first, then the link.
    expect((landAfterSignIn as jest.Mock).mock.calls[0]![0]).toBe("/welcome?resume=new&next=%2Fauthorize%3Frequest_id%3Dabc");
  });

  test("a new name goes through setup before Tex, even when the list shows the workspace first", async () => {
    mockAnswers.set(SETTINGS, { on: true, google: false });
    mockAnswers.set(WORKSPACES, []);
    const view = mount(LoginGate);
    await view.type("login-contact", "nora@example.com");
    await view.press("login-submit");
    mockAuthenticated = true;
    await view.type("login-code", "123456");
    expect(view.byId("one-sign-in-name")).not.toBeNull();
    mockAnswers.set(WORKSPACES, HAS_HANDLE);
    await act(async () => view.rerender());
    expect((landAfterSignIn as jest.Mock).mock.calls).toHaveLength(1);
    expect((landAfterSignIn as jest.Mock).mock.calls[0]![0]).toBe("/welcome?resume=new&next=%2Ftex");
  });
});

describe("Google's start", () => {
  test("the Convex site URL, and the start URL carrying only the key's hash", () => {
    expect(convexSiteUrl(undefined, "https://example-deployment.convex.cloud")).toBe("https://example-deployment.convex.site");
    expect(convexSiteUrl("https://site.example/", "https://example-deployment.convex.cloud")).toBe("https://site.example");
    expect(convexSiteUrl(undefined, undefined)).toBeNull();
    const url = new URL(googleStartUrl("https://example-deployment.convex.site", "h".repeat(43), "/tex", true));
    expect(url.pathname).toBe("/auth/google/start");
    expect(Object.fromEntries(url.searchParams)).toEqual({ key_hash: "h".repeat(43), next: "/tex", from: "tex" });
  });
});

describe("/login/google", () => {
  const has = { g: true, key: true };

  test("each googleState kind maps to its step", () => {
    expect(googleStep(undefined, has)).toEqual({ step: "loading" });
    expect(googleStep({ kind: "ready" }, has)).toEqual({ step: "signingIn" });
    expect(googleStep({ kind: "email_code", masked: "a•••@work.com" }, has)).toEqual({ step: "emailCode", masked: "a•••@work.com" });
    expect(googleStep({ kind: "phone", allowNew: false }, has)).toEqual({ step: "phone", allowNew: false });
    expect(googleStep({ kind: "attach_needs_email_proof" }, has)).toEqual({ step: "attach" });
    for (const reason of ["unverified", "ambiguous", "expired", "too_many"] as const) {
      expect(googleStep({ kind: "refused", reason }, has)).toEqual({ step: "refused", ...REFUSED_COPY[reason] });
    }
    // No g, or no key in this tab, is an ended sign-in.
    expect(googleStep({ kind: "ready" }, { g: false, key: true })).toEqual({ step: "refused", ...REFUSED_COPY.expired });
    expect(googleStep({ kind: "ready" }, { g: true, key: false })).toEqual({ step: "refused", ...REFUSED_COPY.expired });
  });

  test("refusals are plain words, never the raw reason", () => {
    for (const copy of Object.values(REFUSED_COPY)) expect(`${copy.title} ${copy.message}`).not.toMatch(/too_many|unverified|ambiguous|expired\b/);
    expect(REFUSED_COPY.too_many.message).toBe("Too many codes were sent to that address. Try again in an hour.");
  });

  function arrive(state: unknown, params: Record<string, string> = { g: "row1" }) {
    sessionStorage.setItem(GOOGLE_KEY_STORAGE, "k".repeat(43));
    mockParams = params;
    if (state !== undefined) mockAnswers.set(GOOGLE_STATE, state);
    return mount(GoogleSignInScreen);
  }

  test("ready signs in at once with g and the key", async () => {
    mockAnswers.set(WORKSPACES, HAS_HANDLE);
    arrive({ kind: "ready" });
    await act(async () => {});
    expect(mockSignIns).toEqual([{ provider: "google", args: { g: "row1", key: "k".repeat(43) } }]);
  });

  test("email_code asks for the mailed code, then signs in with it", async () => {
    const view = arrive({ kind: "email_code", masked: "a•••@work.com" });
    expect(view.byId("google-email-code")).not.toBeNull();
    expect(view.text()).toContain("a•••@work.com");
    await view.type("google-email-code-boxes", "654321");
    expect(mockSignIns).toEqual([{ provider: "google", args: { g: "row1", key: "k".repeat(43), emailCode: "654321" } }]);
  });

  test("a wrong code outlines the boxes in the error colour until they type again", async () => {
    const view = arrive({ kind: "email_code", masked: "a•••@work.com" });
    expect(view.byId("google-email-code-boxes")!.getAttribute("aria-invalid")).not.toBe("true");
    await view.type("google-email-code-boxes", "000000");
    expect(view.byId("google-email-code-boxes")!.getAttribute("aria-invalid")).toBe("true");
    await view.type("google-email-code-boxes", "1");
    expect(view.byId("google-email-code-boxes")!.getAttribute("aria-invalid")).not.toBe("true");
  });

  test("phone asks for the number, texts it, and signs in with phone and code; I'm new only when allowed", async () => {
    const view = arrive({ kind: "phone", allowNew: true });
    expect(view.byId("google-phone")).not.toBeNull();
    expect(view.byId("google-new")).not.toBeNull();
    await view.type("google-phone-field", "5555550100");
    await view.press("google-phone-send");
    expect(view.byId("google-phone-code")).not.toBeNull();
    await view.type("google-phone-code-boxes", "111222");
    expect(mockSignIns).toEqual([
      { provider: "google", args: { g: "row1", key: "k".repeat(43), phone: "+15555550100", code: "111222" } },
    ]);
    view.unmount();
    const tex = arrive({ kind: "phone", allowNew: false });
    expect(tex.byId("google-new")).toBeNull();
  });

  test("a refusal, or no g at all, says so in words with the way back to /login", async () => {
    const refused = arrive({ kind: "refused", reason: "too_many" }, { g: "row1", next: "/tex", from: "tex" });
    expect(refused.byId("google-refused")).not.toBeNull();
    expect(refused.text()).toContain("Try again in an hour");
    await refused.press("google-back");
    expect(mockRouter.replace).toHaveBeenLastCalledWith("/login?next=%2Ftex&from=tex");
    refused.unmount();
    const none = arrive(undefined, {});
    expect(none.byId("google-refused")).not.toBeNull();
    expect(none.text()).toContain("has ended");
  });
});

describe("after a phone sign-in into an account with an email", () => {
  test("Google is attached through the emailed proof, then they land", async () => {
    sessionStorage.setItem(GOOGLE_KEY_STORAGE, "k".repeat(43));
    mockParams = { g: "row1" };
    mockAnswers.set(GOOGLE_STATE, { kind: "phone", allowNew: true });
    mockAnswers.set(WORKSPACES, HAS_HANDLE);
    const view = mount(GoogleSignInScreen);
    await view.type("google-phone-field", "5555550100");
    await view.press("google-phone-send");
    mockAuthenticated = true;
    await view.type("google-phone-code-boxes", "111222");
    expect(landAfterSignIn).not.toHaveBeenCalled();
    mockAnswers.set(GOOGLE_STATE, { kind: "attach_needs_email_proof" });
    await act(async () => view.rerender());
    await act(async () => {});
    expect(mockMutations.filter((m) => m.name === "functions/oneSignIn:attachGoogle")).toEqual([
      { name: "functions/oneSignIn:attachGoogle", args: { g: "row1", key: "k".repeat(43) } },
    ]);
    expect((landAfterSignIn as jest.Mock).mock.calls[0]![0]).toBe("/tex");
  });
});

describe("Account settings: Google under sign-in methods", () => {
  test("nothing without a Google sign-in; the row and Remove with one", async () => {
    mockAuthenticated = true;
    mockAnswers.set("functions/oneSignIn:myGoogle", null);
    const none = mount(GoogleSignInCard);
    expect(none.byId("sign-in-google")).toBeNull();
    none.unmount();
    mockAnswers.set("functions/oneSignIn:myGoogle", { email: "nora@example.com" });
    const view = mount(GoogleSignInCard);
    expect(view.text()).toContain("nora@example.com");
    await view.press("sign-in-google-remove");
    expect(mockMutations).toEqual([]);
    await view.press("sign-in-google-confirm");
    expect(mockMutations.map((m) => m.name)).toEqual(["functions/oneSignIn:removeGoogle"]);
  });
});
