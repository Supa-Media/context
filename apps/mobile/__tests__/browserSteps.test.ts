/**
 * @jest-environment jsdom
 */

/**
 * The router's record of the browser's steps, as `features/app/browserSteps.ts` mends it: a page gone back to must
 * not be written over the one ahead of it, or Forward can't find that one and remakes the whole console.
 */

import { expect, test } from "@jest/globals";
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
