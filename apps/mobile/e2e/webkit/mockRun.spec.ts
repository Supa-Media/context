import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

/**
 * A mock runs only once Run is pressed: the real widget
 * (`mockFrame/widget.ts`) with the real Worker (`infra/embed-sandbox`) in a real
 * engine. jsdom enforces no sandbox, so `mockRun.test.ts` can only say which
 * frame is made; whether the page's script ran is this file's to show.
 */

const APP = "https://context.lc";
const EMBED = "https://context-embed.example.workers.dev";
const REPO = join(__dirname, "../../../..");
const MOCK = '<p id="shown">Drawn</p><input id="typed"><script>document.getElementById("shown").textContent = "Ran";</script>';

async function openNote(page: Page): Promise<string[]> {
  const worker = ((await import(pathToFileURL(join(REPO, "infra/embed-sandbox/src/worker.js")).href)) as { default: { fetch(request: Request, env: unknown): Promise<Response> } }).default;
  const bundle = await build({
    stdin: {
      contents: `import { MockFrameWidget } from "./apps/mobile/features/console/files/mockFrame/widget";
        const host = { origin: ${JSON.stringify(EMBED)}, notePath: () => "a.md", read: async () => ${JSON.stringify(MOCK)} };
        for (const source of [{ kind: "inline", html: ${JSON.stringify(MOCK)} }, { kind: "file", path: "a.html" }]) document.body.append(new MockFrameWidget("mock", source, host, 200).toDOM());`,
      resolveDir: REPO,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN": '""', "process.env.NODE_ENV": '"production"' },
  });
  const asked: string[] = [];
  await page.context().route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === APP) return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><title>app</title><body></body>' });
    asked.push(url.origin + url.pathname);
    if (url.origin !== EMBED) return route.abort();
    const answer = await worker.fetch(new Request(url), { FRAME_ANCESTORS: APP });
    return route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: Buffer.from(await answer.arrayBuffer()) });
  });
  await page.goto(`${APP}/note`);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  return asked;
}

test("a fence and a file are drawn without running, and each runs once its own Run is pressed", async ({ page }) => {
  const asked = await openNote(page);
  const blocks = page.locator(".cm-lp-mock-block");
  await expect(blocks).toHaveCount(2);
  for (const at of [0, 1]) await expect(blocks.nth(at).frameLocator("iframe").locator("#shown")).toHaveText("Drawn");
  // Long enough for a script to have run, had it been let.
  await page.waitForTimeout(1000);
  for (const at of [0, 1]) await expect(blocks.nth(at).frameLocator("iframe").locator("#shown")).toHaveText("Drawn");
  expect(asked).toEqual([]);

  await blocks.nth(0).getByRole("button", { name: "Run" }).click();
  await expect(blocks.nth(0).frameLocator("iframe").locator("#shown")).toHaveText("Ran");
  await blocks.nth(0).frameLocator("iframe").locator("#typed").fill("hello");
  await expect(blocks.nth(1).frameLocator("iframe").locator("#shown")).toHaveText("Drawn");

  await blocks.nth(1).getByRole("button", { name: "Run" }).click();
  await expect(blocks.nth(1).frameLocator("iframe").locator("#shown")).toHaveText("Ran");
});

/** The same widget inside a real editor, the caret at the end of the note. */
async function openEditor(page: Page, mock = MOCK): Promise<void> {
  const bundle = await build({
    stdin: {
      contents: `import { EditorState } from "@codemirror/state";
        import { EditorView } from "@codemirror/view";
        import { livePreview, livePreviewStyles, markdownLanguage } from "./features/console/files/livePreview";
        import { mockHost } from "./features/console/files/mockFrame/host";
        import { mockPinStyles } from "./features/console/files/mockFrame/styles";
        // Laid out as the app does; the palette is left out, since only sizes are read here.
        document.head.append(Object.assign(document.createElement("style"), { textContent: livePreviewStyles + mockPinStyles({}, undefined) }));
        const doc = ${JSON.stringify(`before\n\n\`\`\`html-preview height=200\n${mock}\n\`\`\`\n\nafter`)};
        const host = { origin: ${JSON.stringify(EMBED)}, notePath: () => "a.md", read: async () => null };
        new EditorView({ parent: document.body, state: EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [markdownLanguage(), livePreview(), mockHost.of(host)] }) }).focus();`,
      resolveDir: join(REPO, "apps/mobile"),
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    alias: { "react-native": "react-native-web" },
    define: { "process.env.EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN": '""', "process.env.NODE_ENV": '"production"' },
  });
  await page.context().route("**/*", (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><title>app</title><body></body>' }));
  await page.goto(`${APP}/note`);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(page.locator(".cm-lp-mock-block")).toHaveCount(1);
}

test("pressing the picture or the words beside Run leaves both in place; the header still opens the source", async ({ page }) => {
  await openEditor(page);
  const block = page.locator(".cm-lp-mock-block");
  for (const at of [".cm-lp-mock-body", ".cm-lp-mock-run-text", ".cm-lp-mock-run-bar"]) {
    const box = (await block.locator(at).boundingBox())!;
    // The bar's own space is its bottom edge; the picture and the words are pressed in the middle.
    const y = at === ".cm-lp-mock-run-bar" ? box.y + box.height - 2 : box.y + box.height / 2;
    await page.mouse.click(box.x + box.width / 2, y);
    await page.waitForTimeout(200);
    await expect(block, at).toHaveCount(1);
    await expect(block.getByRole("button", { name: "Run" }), at).toBeVisible();
  }
  await block.locator(".cm-lp-mock-name").click();
  await expect(block).toHaveCount(0);
});

test("a chart with a height fills it before Run, and a link looks like one", async ({ page }) => {
  await openEditor(page, '<a id="shown" href="https://other.test/x">Link</a>');
  const block = page.locator(".cm-lp-mock-block");
  const [body, frame] = await Promise.all([block.locator(".cm-lp-mock-body").boundingBox(), block.locator("iframe").boundingBox()]);
  expect(body!.height).toBeCloseTo(200, 2);
  expect(frame!.height).toBeCloseTo(200, 2);
  await expect(block.frameLocator("iframe").locator("#shown")).toHaveCSS("text-decoration-line", "underline");
});
