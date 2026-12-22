/**
 * @jest-environment jsdom
 */
/** The real PostHog SDK, started as the app starts it: a known bot sends its one pageview and nothing else. */
import { afterEach, describe, expect, test } from "@jest/globals";
import { PostHog } from "posthog-js";
import { forgetAccount, startPostHog } from "../features/observability/runtime.web";

const options = { apiKey: "phc_fixture", host: "https://us.i.posthog.example", replaySampleRate: 0, pageOrigin: "http://localhost", pagePath: "/" };

function sentBy({ bot }: { bot: boolean }): string[] {
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value: bot ? "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" : "Mozilla/5.0 (Macintosh) AppleWebKit/605 Version/19.0 Safari/605",
  });
  const client = startPostHog(new PostHog(), options);
  const sent: string[] = [];
  client.on("eventCaptured", (event: { event: string }) => void sent.push(event.event));
  for (const name of ["$screen", "$pageview", "visit_started", "visit_touched", "app_active", "button_tapped"]) client.capture(name);
  return sent;
}

test("a visitor keeps the id they are counted by, and an account a past session left is forgotten", () => {
  const client = startPostHog(new PostHog(), options);
  const visitor = client.get_distinct_id();
  forgetAccount(client);
  expect(client.get_distinct_id()).toBe(visitor);
  client.identify("fixture-user");
  forgetAccount(client);
  expect(client.get_distinct_id()).not.toBe("fixture-user");
  expect(client.get_property("$user_id")).toBeUndefined();
});

describe("what leaves the browser", () => {
  afterEach(() => {
    delete (navigator as { userAgent?: string }).userAgent;
    localStorage.clear();
  });

  test("a person's events all do", () => {
    expect(sentBy({ bot: false })).toEqual(["$screen", "$pageview", "visit_started", "visit_touched", "app_active", "button_tapped"]);
  });

  test("a bot's do not, apart from the one that counts it", () => {
    expect(sentBy({ bot: true })).toEqual(["$bot_pageview"]);
  });
});
