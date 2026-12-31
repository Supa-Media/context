/**
 * What a thrown thing may say on a screen (`packages/shared/src/errorWords.ts`): the server's own sentence, or one of ours,
 * and never what a runtime wrote. The last test keeps the raw pattern from coming back in the signed-in app.
 */
import { describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { errorWords } from "../features/console/files/browser/errorWords";
import { appScreens } from "./appScreens";

const OURS = "That didn’t work. Try again.";

describe("errorWords", () => {
  test.each([
    new Error("[CONVEX Q(functions/shares:listSharedWithMe)] [Request ID: f505efe6a173a273] Server Error\n  Called by client"),
    new Error("Uncaught Error: two access rows for twin"),
    new TypeError("Cannot read properties of undefined (reading 'id')"),
    new TypeError("Failed to fetch"),
    new Error("Load failed"),
    new Error("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON"),
    new Error("500"),
    new Error("500 Internal Server Error"),
    new Error("NOT_AUTHENTICATED"),
    new Error('{"code":"X"}'),
    new Error("GET https://bucket.example/x?sig=abc refused"),
    new Error(""),
    new ConvexError("a bare string from the server"),
    new ConvexError({ code: "X", message: "[Request ID: 1] Server Error" }),
    "a thrown string",
    null,
    undefined,
  ])("says our sentence instead of %p", (thrown) => {
    expect(errorWords(thrown, OURS)).toBe(OURS);
  });

  test("the server's sentence for people is shown, and so is one this app threw", () => {
    expect(errorWords(new ConvexError({ code: "NAME_TAKEN", message: "That name is taken. Try another." }), OURS)).toBe("That name is taken. Try another.");
    for (const said of ["Every editor already has this note.", "Your context could not be reached.", "Your microphone is off. Turn it on in Settings."]) {
      expect(errorWords(new Error(said), OURS)).toBe(said);
    }
  });
});

test("no screen outside the staff pages prints a thrown error's own message", () => {
  const root = join(__dirname, "../features");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name) && !name.includes(".generated.")) files.push(path);
    }
  };
  walk(root);
  appScreens.forEach(walk);
  // Meetings' saving rules make sentences for people too, and left `features` for their package.
  walk(join(__dirname, "../../../packages/meetings/saving"));
  // The staff pages; logs; and the two sandboxes, whose text goes to the plugin runtime and the editor's host.
  const allowed = /features\/(admin|e2e)\/|browser\/errorWords\.ts$|webview\/entry\.ts$|plugins\/useRuntime\.ts$/;
  const found = files.filter((path) => {
    if (allowed.test(path)) return false;
    return readFileSync(path, "utf8")
      .split("\n")
      .some((line) => /instanceof Error[^?]*\?\s*\w+\.message/.test(line) && !line.includes("reason=${"));
  });
  expect(found.map((path) => relative(root, path))).toEqual([]);
});
