/**
 * The console reaches the Projects screens only through the SDK's folder contract, and they import nothing of the
 * console's (`docs/decisions/app-and-console/app-screens.md`), so a page of theirs can be replaced on its own.
 *
 * Sabotage, confirmed: `@context/projects/screens` imported in `FolderPage.tsx`, or the console's `pageCache` in
 * `RankedList.tsx`, or `../old/StepTrack` in `cardStatus.ts`, or a new file in `screens/old`, or `FolderChecks` exported
 * from `bundledApps.ts`, or `./lifecycle` imported in `indexedLifecycles.ts`.
 */
import { expect, jest, test } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { appScreens } from "./appScreens";

const features = join(__dirname, "../features");
const screens = join(__dirname, "../../../packages/projects/screens");
const meetingScreens = join(__dirname, "../../../packages/meetings/screens");
/** The only files here that may name the app's package. The checks of the whole repository are `scripts/sdkAppRemoval.test.mjs`'s. */
const wiring = ["bundledApps", "bundledScreens"].map((name) => `console/plugins/${name}.ts`);

/**
 * The pages as they were before they were rebuilt on `@context/sdk/screens`. Only shrinks: delete a page's files and its
 * lines here once its new one is on for everyone (SUPA-542).
 */
const OLD = ["CardSteps", "FocusHead", "FocusPage", "LifecycleStatus", "ProjectLinks", "ProjectWorkRow", "RankedList", "RankedTrail", "RowStep", "StepTrack"];
/** What still draws the old pages. A new page never does. */
const DRAWS_OLD = ["views.tsx"];

const filesOf = (root: string) =>
  (readdirSync(root, { recursive: true }) as string[]).map((file) => file.split("\\").join("/")).filter((file) => /\.tsx?$/.test(file));
const files = filesOf(features).filter((file) => !file.startsWith("e2e/"));

/** Each file `file` imports, by its path under `root`, and each package by name. */
const imports = (root: string, file: string): string[] =>
  [...readFileSync(join(root, file), "utf8").matchAll(/(?:\bfrom|\bimport|\bimport\(|\brequire\()\s*"([^"\n]+)"/g)].map(([, name]) =>
    name!.startsWith(".") ? relative(root, join(root, file, "..", name!)) : name!,
  );

test("only the wiring names the Projects package", () => {
  const naming = files.filter((file) => imports(features, file).some((name) => /(^@context|packages)\/projects(\/|$)/.test(name)));
  expect(naming.sort()).toEqual(wiring);
});

test("an app's screens import only the SDK, shared helpers, their own package and React", () => {
  expect(appScreens).toContain(screens);
  expect(filesOf(screens).length).toBeGreaterThan(20);
  const outside = appScreens.flatMap((folder) =>
    filesOf(folder).flatMap((file) =>
      imports(folder, file)
        .filter((name) => !/^(@context\/(sdk|shared)(\/|$)|react(-native)?$|\.\.\/((src|rules)\/)?\w+(\.js)?$|(old\/|logic\/|app\/)?\w+$)/.test(name))
        .map((name) => `${relative(join(__dirname, "../../.."), folder)}/${file} imports ${name}`),
    ),
  );
  expect(outside).toEqual([]);
});

test("the old pages only get fewer, and only what still draws them imports them", () => {
  const own = filesOf(screens);
  expect(own.filter((file) => file.startsWith("old/")).sort()).toEqual(OLD.map((name) => `old/${name}.tsx`));
  const drawing = own.filter((file) => !file.startsWith("old/") && imports(screens, file).some((name) => name.startsWith("old/")));
  expect(drawing).toEqual(DRAWS_OLD);
});

test("what the console reads of its apps when it opens loads no screen", () => {
  const loaded: string[] = [];
  jest.isolateModules(() => {
    for (const name of ["@context/projects/screens", "@context/meetings/screens", "@context/sdk/screens", "@context/sdk/folder/parts"]) {
      jest.doMock(name, () => {
        loaded.push(name);
        return {};
      });
    }
    expect((require("../features/console/plugins/appViews") as typeof import("../features/console/plugins/appViews")).projectAppId).toBeTruthy();
    expect(loaded).toEqual([]);
    const { folderScreens, meetingScreens } = require("../features/console/plugins/bundledScreens") as typeof import("../features/console/plugins/bundledScreens");
    // Nor does the list of them, and an app's page loads its own app's alone.
    expect(loaded).toEqual([]);
    meetingScreens();
    expect(loaded).toEqual(["@context/meetings/screens"]);
    expect(folderScreens.views).toBeUndefined();
    expect(loaded).toEqual(["@context/meetings/screens", "@context/projects/screens"]);
  });
});

test("what an app draws over every page brings none of its pages with it", () => {
  const own = new Map(filesOf(meetingScreens).map((file) => [file.replace(/\.tsx?$/, ""), file]));
  const reached = new Set(["everywhere"]);
  for (const name of reached) for (const next of own.has(name) ? imports(meetingScreens, own.get(name)!) : []) reached.add(next);
  // It is in Context's first load, so a name added here is bytes everybody waits for. `contract` is only types.
  expect([...reached].sort()).toEqual([
    "../src/contract", "@context/sdk/screens", "NotSavedNotice", "RecordingPill", "SoundMeter", "everywhere", "logic/recordingWords", "react", "react-native", "useMeetingsApp",
  ]);
});

test("the console's reads load neither a screen nor the rules for a sheet's steps", () => {
  const loaded: string[] = [];
  jest.isolateModules(() => {
    for (const name of ["@context/sdk/screens", "@context/sdk/folder/parts", "@context/projects/screens/logic/lifecycle"]) {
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
