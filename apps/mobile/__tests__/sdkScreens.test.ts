/**
 * An app package draws from `@context/sdk/screens`, which the host supplies (`sdkHost.js`). These hold the parts the
 * typecheck can't: that every name the SDK declares is really there at run time, that Metro uses the list jest does,
 * and that a host which supplies nothing fails with a sentence.
 */
import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as screens from "@context/sdk/screens";

const { HOST_MODULES } = require("../sdkHost") as { HOST_MODULES: Record<string, string> };
const sdk = join(__dirname, "../../../packages/sdk/screens");

describe("the controls an app's screens draw with", () => {
  test("every value the SDK declares is supplied by the host", () => {
    const declared = [...readFileSync(join(sdk, "index.d.ts"), "utf8").matchAll(/^export (?:const|function) (\w+)/gm)].map((found) => found[1]!);
    expect(declared.length).toBeGreaterThan(25);
    expect(declared.filter((name) => (screens as Record<string, unknown>)[name] === undefined)).toEqual([]);
    // Nothing reaches an app that the contract does not name.
    expect(Object.keys(screens).filter((name) => !declared.includes(name))).toEqual([]);
  });

  test("Metro puts the host's file in the SDK's place, on every platform", () => {
    const config = require("../metro.config") as {
      resolver: { resolveRequest: (context: unknown, name: string, platform: string) => unknown };
    };
    for (const platform of ["web", "ios", "android"]) {
      expect(config.resolver.resolveRequest({}, "@context/sdk/screens", platform)).toEqual({
        type: "sourceFile",
        filePath: HOST_MODULES["@context/sdk/screens"],
      });
    }
  });

  test("a host that supplies nothing is told so", () => {
    expect(() => require("../../../packages/sdk/screens/index.js")).toThrow("The host must provide @context/sdk/screens");
  });
});
