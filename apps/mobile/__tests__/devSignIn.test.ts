import { describe, expect, it } from "@jest/globals";
import { FAILED, NOT_ALLOWED, NOT_HERE, requestDevCode } from "../features/auth/devSignIn";

const answer = (status: number, body: string) => (async () => new Response(body, { status })) as unknown as typeof fetch;

describe("requestDevCode", () => {
  it("asks this host's router, by POST, for the persona", async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return new Response('{"email":"alpha@supa.media","code":"123456"}', { status: 200 });
    }) as unknown as typeof fetch;
    expect(await requestDevCode("alpha", fetchImpl)).toEqual({ email: "alpha@supa.media", code: "123456" });
    expect(calls[0]![0]).toBe("/dev-sign-in/code");
    expect(calls[0]![1]?.method).toBe("POST");
    expect(calls[0]![1]?.body).toBe('{"persona":"alpha"}');
  });

  it("says where it works when the host has no dev sign-in, including production's app page", async () => {
    expect(await requestDevCode("alpha", answer(404, "{}"))).toEqual({ error: NOT_HERE });
    expect(await requestDevCode("alpha", answer(200, "<!doctype html>"))).toEqual({ error: NOT_HERE });
  });

  it("says Access didn't vouch on a refusal, and fails plainly otherwise", async () => {
    expect(await requestDevCode("alpha", answer(403, "{}"))).toEqual({ error: NOT_ALLOWED });
    expect(await requestDevCode("alpha", answer(500, "{}"))).toEqual({ error: FAILED });
  });
});
