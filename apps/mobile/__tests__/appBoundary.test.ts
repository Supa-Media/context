/**
 * The console reaches the Projects screens only through the SDK's folder contract, and they import nothing of the
 * console's (`docs/decisions/app-and-console/app-screens.md`), so a page of theirs can be replaced on its own.
 *
 * Sabotage, confirmed: `./projects/RankedList` imported in `FolderPage.tsx`, or `../pageCache` in `RankedList.tsx`, or
 * `ProjectChecks` exported from `bundledApps.ts`, or `./lifecycle` imported in `indexedLifecycles.ts`.
 */
import { expect, jest, test } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const features = join(__dirname, "../features");
const screens = "console/files/folderPage/projects/";
const wiring = ["appItems", "appReads", "appViews"].map((name) => `console/files/folderPage/appHost/${name}.ts`);
/** A request that has to become an SDK action before the old folder goes: it sits with the screens and is the console's. */
const request = `${screens}lifecycleNoInbox.ts`;

const files = (readdirSync(features, { recursive: true }) as string[])
  .map((file) => file.split("\\").join("/"))
  .filter((file) => /\.tsx?$/.test(file) && !file.startsWith("e2e/"));

/** Each file here that `file` imports, by its path under `features`, and each package by name. */
const imports = (file: string): string[] =>
  [...readFileSync(join(features, file), "utf8").matchAll(/(?:\bfrom|\bimport|\bimport\(|\brequire\()\s*"([^"]+)"/g)].map(([, name]) =>
    name!.startsWith(".") ? relative(features, join(features, file, "..", name!)) : name!,
  );

test("only the wiring names a Projects screen", () => {
  const naming = files.filter((file) => !file.startsWith(screens) && imports(file).some((name) => name.startsWith(screens) && `${name}.ts` !== request));
  expect(naming.sort()).toEqual(wiring);
});

test("the Projects screens import only the SDK, shared helpers, their own package and React", () => {
  const own = files.filter((file) => file.startsWith(screens) && file !== request);
  expect(own.length).toBeGreaterThan(20);
  const outside = own.flatMap((file) =>
    imports(file)
      .filter((name) => !name.startsWith(screens) && !/^(@context\/(sdk|shared|projects)(\/|$)|react(-native)?$)/.test(name))
      .map((name) => `${file} imports ${name}`),
  );
  expect(outside).toEqual([]);
});

test("what the console reads of its apps when it opens loads no screen", () => {
  const loaded: string[] = [];
  jest.isolateModules(() => {
    for (const name of ["@context/projects/screens", "@context/sdk/screens", "@context/sdk/folder/parts"]) {
      jest.doMock(name, () => {
        loaded.push(name);
        return {};
      });
    }
    expect((require("../features/console/plugins/appViews") as typeof import("../features/console/plugins/appViews")).projectAppId).toBeTruthy();
    expect(loaded).toEqual([]);
    // The stand-ins do hear a screen being loaded.
    require("../features/console/plugins/bundledScreens");
    expect(loaded).toContain("@context/projects/screens");
  });
});

test("the console's reads load neither a screen nor the rules for a sheet's steps", () => {
  const loaded: string[] = [];
  jest.isolateModules(() => {
    for (const name of ["@context/sdk/screens", "@context/sdk/folder/parts", "../features/console/files/folderPage/projects/lifecycle"]) {
      jest.doMock(name, () => {
        loaded.push(name);
        return {};
      });
    }
    const { appReads } = require("../features/console/files/folderPage/appHost/appReads") as typeof import("../features/console/files/folderPage/appHost/appReads");
    expect(appReads.readDirectory).toBeInstanceOf(Function);
  });
  expect(loaded).toEqual([]);
});
