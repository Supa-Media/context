/**
 * The console reaches the Projects screens only through the SDK's folder contract, and they import nothing of the
 * console's (`docs/decisions/app-and-console/app-screens.md`), so a page of theirs can be replaced on its own.
 *
 * Sabotage, confirmed: `@context/projects/screens` imported in `FolderPage.tsx`, or the console's `pageCache` in
 * `ProjectList.tsx`, or `FolderChecks` exported
 * from `bundledApps.ts`, or `./lifecycle` imported in `indexedLifecycles.ts`.
 */
import { expect, jest, test } from "@jest/globals";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { appScreens } from "./appScreens";

const features = join(__dirname, "../features");
const screens = join(__dirname, "../../../packages/projects/screens");
const meetingScreens = join(__dirname, "../../../packages/meetings/screens");
/** The only files here that may name the app's package. The checks of the whole repository are `scripts/sdkAppRemoval.test.mjs`'s. */
const wiring = ["bundledApps", "bundledScreens"].map((name) => `console/plugins/${name}.ts`);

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

/** Libraries that draw and nothing else, which an app names as it names React Native. */
const DRAWING = ["react-dom", "react-native-gesture-handler", "react-native-reanimated", "react-native-safe-area-context", "react-native-svg"];
/** What an app still takes from a library of the console's. Each goes behind `packages/<app>/host`, and this list only gets shorter. */
const STILL_TAKES: readonly string[] = [
  "packages/bots/screens/page/PanelBotHook.tsx imports convex/react",
  "packages/mail/screens/app/live/LivePage.tsx imports expo-router",
  "packages/mail/screens/app/live/useLivePorts.tsx imports expo-router",
  "packages/mail/screens/app/parts/PictureShrinker.tsx imports expo-file-system",
  "packages/mail/screens/app/parts/PictureShrinker.tsx imports react-native-webview",
  "packages/mail/screens/app/parts/pageComment.web.ts imports @codemirror/view",
  "packages/mail/screens/app/parts/pickFiles.ts imports expo-document-picker",
  "packages/mail/screens/app/parts/pickFiles.ts imports expo-image-picker",
  "packages/mail/screens/app/parts/pictureOut.ts imports expo-file-system",
  "packages/mail/screens/app/parts/pictureOut.ts imports expo-sharing",
  "packages/mail/screens/page/MailThread.tsx imports convex/values",
  "packages/mail/screens/page/useMailIO.ts imports convex/react",
];
/** Host groups whose contract is still the console's own types. The same: each gets its own words, and leaves this list. */
const STILL_BORROWS: readonly string[] = [
  "bots/host/chat.d.ts",
  "bots/host/checks.d.ts",
  "bots/host/draw.d.ts",
  "bots/host/faces.d.ts",
  "bots/host/folder.d.ts",
  "bots/host/mail.d.ts",
  "bots/host/server.d.ts",
  "bots/host/shell.d.ts",
  "bots/host/start.d.ts",
  "mail/host/approvals.d.ts",
  "mail/host/botCards.d.ts",
  "mail/host/bots.d.ts",
  "mail/host/comments.d.ts",
  "mail/host/draw.d.ts",
  "mail/host/editor.d.ts",
  "mail/host/faces.d.ts",
  "mail/host/files.d.ts",
  "mail/host/notes.d.ts",
  "mail/host/offline.d.ts",
  "mail/host/people.d.ts",
  "mail/host/places.d.ts",
  "mail/host/shell.d.ts",
  "mail/host/start.d.ts",
  "mail/host/tex.d.ts",
  "mail/host/texChat.d.ts",
  "mail/host/voice.d.ts",
  "organization/host/areas.d.ts",
  "organization/host/bots.d.ts",
  "organization/host/data.d.ts",
  "organization/host/draw.d.ts",
  "organization/host/faces.d.ts",
  "organization/host/folder.d.ts",
  "organization/host/notes.d.ts",
  "organization/host/page.d.ts",
  "organization/host/places.d.ts",
  "organization/host/settings.d.ts",
  "organization/host/shell.d.ts",
  "organization/host/start.d.ts",
];

test("an app's screens import only the SDK, shared helpers, their own package, React and what draws", () => {
  expect(appScreens).toContain(screens);
  expect(filesOf(screens).length).toBeGreaterThan(20);
  const outside = appScreens.flatMap((folder) => {
    const own = folder.split(/[\\/]/).at(-2)!;
    const allowed = (name: string) =>
      /^(@context\/(sdk|shared)(\/|$)|react(-native)?$)/.test(name) || DRAWING.includes(name) || name.startsWith(`@context/${own}/host/`) ||
      // A path of its own: in `screens`, or beside it in the package.
      /^(\.\.\/)?[\w-]+(\.\w+)*(\/[\w.-]+)*$/.test(name) && !/^(convex|expo|react)/.test(name);
    return filesOf(folder).filter((file) => !/__tests__/.test(file)).flatMap((file) =>
      imports(folder, file).filter((name) => /^[@\w./-]+$/.test(name) && !allowed(name)).map((name) => `packages/${own}/screens/${file} imports ${name}`),
    );
  });
  expect([...new Set(outside)].sort()).toEqual(STILL_TAKES);
});

test("what an app asks the console for is written in the app's own package", () => {
  const packages = join(__dirname, "../../../packages");
  const groups = readdirSync(packages).flatMap((app) => (existsSync(join(packages, app, "host")) ? readdirSync(join(packages, app, "host")).map((file) => `${app}/host/${file}`) : []));
  const contracts = groups.filter((file) => file.endsWith(".d.ts"));
  expect(contracts.filter((file) => /"@\/features/.test(readFileSync(join(packages, file), "utf8")))).toEqual(STILL_BORROWS);
  // Each is supplied by a file of the console's, and throws where nobody supplies it.
  for (const file of contracts) {
    const [app, , name] = file.replace(".d.ts", "").split("/");
    expect(existsSync(join(features, `console/appHosts/${app}/${name}.ts`))).toBe(true);
    expect(groups).toContain(`${app}/host/${name}.js`);
  }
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
    "../src/contract", "../src/note.js", "../src/protocol.js", "../src/scheduled.js", "../src/summary.js", "@context/sdk/screens", "MeetingSettings",
    "NextMeetingCard", "NotSavedNotice", "OnNote", "PauseButton", "RecorderBar", "RecordingPill", "RedoSummary", "SoundMeter", "StartMeeting", "everywhere",
    "logic/recordingWords", "logic/words", "react", "react-native", "useMeetingsApp",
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
