/**
 * An app package draws from `@context/sdk/screens`, and reads and draws its folder from `@context/sdk/folder`; the host
 * supplies them (`sdkHost.js`). These hold the parts the
 * typecheck can't: that every name the SDK declares is really there at run time, that every builder uses the list jest
 * does, and that a host which supplies nothing fails with a sentence.
 */
import { describe, expect, test } from "@jest/globals";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as folder from "@context/sdk/folder";
import * as parts from "@context/sdk/folder/parts";
import * as screens from "@context/sdk/screens";

const { HOST_MODULES } = require("../sdkHost") as { HOST_MODULES: Record<string, string> };
const sdk = join(__dirname, "../../../packages/sdk");
/** Each module, what the host supplies for it, one name of it, and the file that supplies it. */
const modules = [
  { name: "screens", supplied: screens, least: 25, one: "ListRow", file: "screens.ts" },
  { name: "folder", supplied: folder, least: 25, one: "folderItems", file: "folder.ts" },
  { name: "folder/parts", supplied: parts, least: 6, one: "GroupHead", file: "folderParts.ts" },
] as const;

describe.each(modules)("@context/sdk/$name, which the host supplies", ({ name, supplied, least, one, file }) => {
  const module = `@context/sdk/${name}`;

  test("every value the SDK declares is supplied by the host", () => {
    const declared = [...readFileSync(join(sdk, name, "index.d.ts"), "utf8").matchAll(/^export (?:const|function) (\w+)/gm)].map((found) => found[1]!);
    expect(declared.length).toBeGreaterThanOrEqual(least);
    expect(declared.filter((name) => (supplied as Record<string, unknown>)[name] === undefined)).toEqual([]);
    // Nothing reaches an app that the contract does not name.
    expect(Object.keys(supplied).filter((name) => !declared.includes(name))).toEqual([]);
  });

  test("Metro puts the host's file in the SDK's place, on every platform", () => {
    const config = require("../metro.config") as {
      resolver: { resolveRequest: (context: unknown, name: string, platform: string) => unknown };
    };
    for (const platform of ["web", "ios", "android"]) {
      expect(config.resolver.resolveRequest({}, module, platform)).toEqual({
        type: "sourceFile",
        filePath: HOST_MODULES[module],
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
         if (${!host}) for (const name of Object.keys(alias)) if (name.startsWith("@context/sdk/")) delete alias[name];
         require("esbuild").build({ ...options, alias, entryPoints: undefined, outdir: undefined, minify: false, write: false, metafile: true,
           logLevel: "silent", stdin: { contents: 'export { ${one} } from "${module}";', resolveDir: "apps/mobile" } })
           .then(({ metafile }) => process.stdout.write(JSON.stringify(Object.keys(metafile.inputs))), (error) => { process.stderr.write(error.message); process.exit(1); });`,
      ],
      { cwd: join(__dirname, "../../.."), encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
    );

  test("the Mac app's on-device console puts the host's file there too", () => {
    const built = build(true);
    expect(built.stderr).toBe("");
    const inputs = JSON.parse(built.stdout) as string[];
    expect(inputs).toContain(`apps/mobile/features/sdk/${file}`);
    expect(inputs).not.toContain(`packages/sdk/${name}/index.js`);
  });

  test("a builder that forgets the host fails to build, rather than shipping a screen that throws", () => {
    const built = build(false);
    expect(built.status).toBe(1);
    expect(built.stderr).toContain(`No matching export in "packages/sdk/${name}/index.js"`);
  });

  test("a host that supplies nothing is told so", () => {
    expect(() => require(`../../../packages/sdk/${name}/index.js`)).toThrow(`The host must provide ${module}`);
  });
});
