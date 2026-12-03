/** @jest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { usePhoneSignIn } from "../features/auth/usePhoneSignIn";
import { useEmailSignIn } from "../features/auth/useEmailSignIn";
import { trackEvent } from "../features/observability/client";

const mockStart = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSignIn = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockEnter = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock("convex/react", () => ({ useAction: () => mockStart, useMutation: () => mockEnter }));
jest.mock("@convex-dev/auth/react", () => ({ useAuthActions: () => ({ signIn: mockSignIn }) }));
jest.mock("../features/observability/client", () => ({ trackEvent: jest.fn() }));
jest.mock("../features/auth/xPixel", () => ({ reportWaitlistSignUp: jest.fn() }));
jest.mock("../features/auth/metaPixel", () => ({ reportMetaLead: jest.fn() }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); jest.clearAllMocks(); });
function mount<T>(hook: () => T) {
  let state!: T;
  function Harness() { state = hook(); return null; }
  const node = document.createElement("div"); document.body.append(node);
  const root = createRoot(node);
  act(() => root.render(createElement(Harness)));
  cleanups.push(() => { act(() => root.unmount()); node.remove(); });
  return () => state;
}

describe("phone funnel at the operation boundary", () => {
  test("waitlist success follows the server reply, and includes no contact or receipt", async () => {
    mockStart.mockResolvedValue({ status: "joined", receipt: "private-receipt", conversionId: "private-id" });
    const flow = mount(() => usePhoneSignIn({ onSignedIn: jest.fn(), onUnavailable: jest.fn() }));
    act(() => flow().setPhone("+15555550123"));
    await act(async () => { await flow().send(); });
    expect(trackEvent).toHaveBeenNthCalledWith(2, "signup_submitted", { method: "phone", resend: false });
    expect(trackEvent).toHaveBeenNthCalledWith(3, "signup_result", { method: "phone", result: "joined", resend: false });
    expect(JSON.stringify(jest.mocked(trackEvent).mock.calls)).not.toMatch(/15555550123|private/);
  });
  test("a refused verification is a failure, never a conversion", async () => {
    mockStart.mockResolvedValue({ status: "sent", phone: "+15555550123" });
    mockSignIn.mockResolvedValue({ signingIn: false });
    const signed = jest.fn();
    const flow = mount(() => usePhoneSignIn({ onSignedIn: signed, onUnavailable: jest.fn() }));
    await act(async () => { await flow().send(); });
    await act(async () => { await flow().verify("123456"); });
    expect(trackEvent).toHaveBeenLastCalledWith("signin_code_result", { method: "phone", result: "failed" });
    expect(signed).not.toHaveBeenCalled();
  });
  test("a server exception produces a coarse failure without quoting it", async () => {
    mockStart.mockRejectedValue(new Error("private phone and credentials"));
    const flow = mount(() => usePhoneSignIn({ onSignedIn: jest.fn(), onUnavailable: jest.fn() }));
    await act(async () => { await flow().send(); });
    expect(trackEvent).toHaveBeenLastCalledWith("signup_result", { method: "phone", result: "failed", resend: false });
  });
});

describe("a link Tex texted, at the operation boundary", () => {
  const token = "a".repeat(64);
  test("shows the phone by its last four digits, and signs in and texts again by the link, never by the number", async () => {
    mockSignIn.mockResolvedValue({ signingIn: true });
    mockStart.mockResolvedValue({ status: "sent" });
    const signed = jest.fn();
    const flow = mount(() => usePhoneSignIn({ onSignedIn: signed, onUnavailable: jest.fn(), link: { token, ending: "0100" } }));
    expect(flow().sentTo).toBe("the phone ending in 0100");
    await act(async () => { await flow().send(true); });
    expect(mockStart).toHaveBeenCalledWith({ token });
    expect(flow().sentTo).toBe("the phone ending in 0100");
    await act(async () => { await flow().verify("123456"); });
    expect(mockSignIn).toHaveBeenCalledWith("text-sign-in-link", { token, code: "123456" });
    expect(signed).toHaveBeenCalled();
  });
  test("another number, once changed to, signs in as any typed number does", async () => {
    mockStart.mockResolvedValue({ status: "sent", phone: "+15555550123" });
    mockSignIn.mockResolvedValue({ signingIn: true });
    const flow = mount(() => usePhoneSignIn({ onSignedIn: jest.fn(), onUnavailable: jest.fn(), link: { token, ending: "0100" } }));
    act(() => flow().changeNumber());
    expect(flow().sentTo).toBeNull();
    act(() => flow().setPhone("+15555550123"));
    await act(async () => { await flow().send(); });
    await act(async () => { await flow().verify("123456"); });
    expect(mockSignIn).toHaveBeenCalledWith("phone-verify", { phone: "+15555550123", code: "123456" });
  });
});

describe("email funnel at the operation boundary", () => {
  test.each([true, false])("verification success is the auth result (%s)", async (signingIn) => {
    mockSignIn.mockResolvedValue({ signingIn });
    const signed = jest.fn();
    const flow = mount(() => useEmailSignIn({ source: "login", onSignedIn: signed }));
    act(() => flow().setEmail("person@example.com"));
    await act(async () => { await flow().verify("123456"); });
    expect(trackEvent).toHaveBeenLastCalledWith("signin_code_result", { method: "email", source: "login", result: signingIn ? "success" : "failed" });
    expect(signed).toHaveBeenCalledTimes(signingIn ? 1 : 0);
    expect(JSON.stringify(jest.mocked(trackEvent).mock.calls)).not.toMatch(/person@example.com|123456/);
  });
});

describe("the YC review account's password", () => {
  test("on /login, the address asks for a password and sends no code", async () => {
    mockSignIn.mockResolvedValue({ signingIn: true });
    const signed = jest.fn();
    const flow = mount(() => useEmailSignIn({ source: "login", onSignedIn: signed }));
    act(() => flow().setEmail(" YC-Review@Supa.Media "));
    await act(async () => { await flow().submitEmail(); });
    expect(flow().step).toBe("password");
    expect(mockSignIn).not.toHaveBeenCalled();
    expect(mockEnter).not.toHaveBeenCalled();
    act(() => flow().setPassword("Abcdefghjk23456789Zz"));
    await act(async () => { await flow().verifyPassword(); });
    expect(mockSignIn).toHaveBeenCalledWith("reviewer-password", { email: "yc-review@supa.media", password: "Abcdefghjk23456789Zz" });
    expect(signed).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(jest.mocked(trackEvent).mock.calls)).not.toMatch(/Abcdefghjk|yc-review/);
  });

  test("a refused password is said, and signs nobody in", async () => {
    mockSignIn.mockResolvedValue({ signingIn: false });
    const signed = jest.fn();
    const flow = mount(() => useEmailSignIn({ source: "login", onSignedIn: signed }));
    act(() => flow().setEmail("yc-review@supa.media"));
    await act(async () => { await flow().submitEmail(); });
    act(() => flow().setPassword("wrong"));
    await act(async () => { await flow().verifyPassword(); });
    expect(flow().error).toMatch(/password didn't work/);
    expect(signed).not.toHaveBeenCalled();
  });

  test("the homepage's card points to /login instead", async () => {
    const flow = mount(() => useEmailSignIn({ source: "homepage", onSignedIn: jest.fn() }));
    act(() => flow().setEmail("yc-review@supa.media"));
    await act(async () => { await flow().submitEmail(); });
    expect(flow().step).toBe("request");
    expect(flow().error).toMatch(/context\.lc\/login/);
    expect(mockSignIn).not.toHaveBeenCalled();
  });
});
