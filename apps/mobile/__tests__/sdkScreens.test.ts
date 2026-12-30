/**
 * An app package draws from `@context/sdk/screens`, which the host supplies (`sdkHost.js`). These hold the parts the
 * typecheck can't: that every name the SDK declares is really there at run time, that every builder uses the list jest
 * does, and that a host which supplies nothing fails with a sentence.
 */
import { describe, expect, test } from "@jest/globals";
import { spawnSync } from "node:child_process";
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

  /** Builds one app screen's import with the Mac console's own options, in a process of its own: esbuild refuses jest's globals. */
  const build = (host: boolean) =>
    spawnSync(
      process.execPath,
      [
        "-e",
        `const { options } = require("./engine/local/console/build.cjs");
         const alias = { ...options.alias };
         if (${!host}) delete alias["@context/sdk/screens"];
         require("esbuild").build({ ...options, alias, entryPoints: undefined, outdir: undefined, minify: false, write: false, metafile: true,
           logLevel: "silent", stdin: { contents: 'export { ListRow } from "@context/sdk/screens";', resolveDir: "apps/mobile" } })
           .then(({ metafile }) => process.stdout.write(JSON.stringify(Object.keys(metafile.inputs))), (error) => { process.stderr.write(error.message); process.exit(1); });`,
      ],
      { cwd: join(__dirname, "../../.."), encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
    );

  test("the Mac app's on-device console puts the host's file there too", () => {
    const built = build(true);
    expect(built.stderr).toBe("");
    const inputs = JSON.parse(built.stdout) as string[];
    expect(inputs).toContain("apps/mobile/features/sdk/screens.ts");
    expect(inputs).not.toContain("packages/sdk/screens/index.js");
  });

  test("a builder that forgets the host fails to build, rather than shipping a screen that throws", () => {
    const built = build(false);
    expect(built.status).toBe(1);
    expect(built.stderr).toContain('No matching export in "packages/sdk/screens/index.js"');
  });

  test("a host that supplies nothing is told so", () => {
    expect(() => require("../../../packages/sdk/screens/index.js")).toThrow("The host must provide @context/sdk/screens");
  });
});
