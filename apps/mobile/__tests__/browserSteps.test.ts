/**
 * @jest-environment jsdom
 */

/**
 * The router's record of the browser's steps, as `features/app/browserSteps.ts` mends it: a page gone back to must
 * not be written over the one ahead of it, or Forward can't find that one and remakes the whole console.
 */

import { expect, jest, test } from "@jest/globals";
import "../features/app/browserSteps";

const { createMemoryHistory } = require("expo-router/build/fork/createMemoryHistory");

test("Forward finds the step it goes to after the browser's own Back, however many", async () => {
  const steps = createMemoryHistory();
  const by = (n: number) =>
    new Promise<void>((done) => {
      window.addEventListener("popstate", () => done(), { once: true });
      window.history.go(n);
    });
  steps.replace({ path: "/mail/harbor", state: "list" });
  steps.push({ path: "/mail/harbor/a.md", state: "chat" });
  steps.push({ path: "/mail/harbor/a.md?thread=t_1", state: "thread" });
  await by(-1);
  // The router records the page it landed on after every step.
  steps.replace({ path: "/mail/harbor/a.md", state: "chat" });
  await by(-1);
  steps.replace({ path: "/mail/harbor", state: "list" });
  await by(1);
  expect(steps.get(steps.index)).toMatchObject({ path: "/mail/harbor/a.md", state: "chat" });
  steps.replace({ path: "/mail/harbor/a.md", state: "chat" });
  await by(1);
  expect(steps.get(steps.index)).toMatchObject({ path: "/mail/harbor/a.md?thread=t_1", state: "thread" });
});

test("a pushed page's own entry, at the same step and address, is not a step the router hears of", async () => {
  const steps = createMemoryHistory();
  const heard = jest.fn();
  const stop = steps.listen(heard);
  const back = () =>
    new Promise<void>((done) => {
      window.addEventListener("popstate", () => done(), { once: true });
      window.history.back();
    });
  steps.push({ path: "/a", state: "a" });
  steps.push({ path: "/bots", state: "bots" });
  // What `PushedPage` does as it opens, and takes back as it closes.
  window.history.pushState({ ...window.history.state, phonePage: "pushed-page-1" }, "");
  await back();
  expect(heard).not.toHaveBeenCalled();
  // The next one leaves the page, and is the router's.
  await back();
  expect(heard).toHaveBeenCalledTimes(1);
  // So is one to the same id at another address: the router replaced the address while the page was open.
  steps.replace({ path: "/a", state: "a" });
  window.history.pushState({ ...window.history.state, phonePage: "pushed-page-2" }, "");
  steps.replace({ path: "/a?note=b", state: "b" });
  await back();
  expect(heard).toHaveBeenCalledTimes(2);
  stop();
});
