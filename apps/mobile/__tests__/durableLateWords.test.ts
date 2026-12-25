/**
 * Words typed just as live sync takes a new note over reach the server once: they go to live sync alone, are on the
 * device before they are sent, and survive a lost answer, a save still on its way, going offline and a reload
 * (SUPA-455). The server is the one `@context/collaboration` runs.
 */
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { readDocument, replaceText, commitUpdate } from "@context/collaboration";
import { memoryStore, type KeyValueStore } from "../features/offline/memory";
import { DurableCollaborationController, type CollaborationResponse } from "../features/console/collaboration/durable";

const PATH = "notes/a.md";
const SAVED = "# Trip\none two";
type Body = { path: string; documentId?: string; update?: string; replacement?: { expectedEtag: string; text: string } };

class Bucket {
  capabilities = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true };
  objects = new Map<string, { etag: string; text: string }>();
  sequence = 0;
  async get(key: string) {
    const object = this.objects.get(key);
    return object === undefined ? null : { etag: object.etag, text: async () => object.text };
  }
  async put(key: string, value: string | Uint8Array | ArrayBuffer, options: { onlyIf?: { etagMatches?: string; absent?: boolean } } = {}) {
    const current = this.objects.get(key);
    if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
    if (options.onlyIf?.absent && current) return null;
    const etag = `e${(this.sequence += 1)}`;
    this.objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
    return { etag };
  }
  async delete(key: string) { this.objects.delete(key); }
  async list({ prefix = "" } = {}) {
    return { objects: [...this.objects].filter(([key]) => key.startsWith(prefix)).map(([key, { etag }]) => ({ key, etag })), truncated: false };
  }
}

const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
let bucket: Bucket;
let etag: string;
let rawEtag: string;
let sent: Body[];
let loseAnswers: number;
let store: KeyValueStore;
let online: boolean;
/** What the device held as each request left. */
let onDevice: string[];
const running: DurableCollaborationController[] = [];

async function serve(body: Body): Promise<CollaborationResponse> {
  const answer = body.replacement !== undefined
    ? await replaceText(bucket, body.path, body.replacement)
    : body.update !== undefined
      ? await commitUpdate(bucket, body.path, { documentId: body.documentId!, update: body.update })
      : await readDocument(bucket, body.path);
  return answer as CollaborationResponse;
}
const stored = async () => (await readDocument(bucket, PATH)).text;

// A controller left running reads again every 30 seconds, and Jest never exits.
afterEach(() => { for (const one of running.splice(0)) one.stop(); });

beforeEach(async () => {
  bucket = new Bucket();
  rawEtag = (await bucket.put(PATH, SAVED))!.etag;
  etag = (await readDocument(bucket, PATH)).etag;
  sent = []; onDevice = []; loseAnswers = 0; online = true;
  store = memoryStore();
});

/** Live sync starting under somebody typing: `drawn` is what the page last drew. */
function join(drawn = SAVED) {
  const controller = new DurableCollaborationController({
    workspaceId: "workspace", path: PATH, scope: "private", initialText: drawn,
    base: () => ({ text: drawn, etag }),
    ...(drawn === SAVED ? {} : { legacyDraft: { baseline: SAVED, desired: drawn, baseEtag: etag } }),
    transport: { mint: async () => "grant", request: async (_token, body) => {
      if (body.update !== undefined || body.replacement !== undefined) {
        sent.push(body);
        onDevice.push(JSON.stringify(await Promise.all((await store.keys()).map((key) => store.get(key)))));
      }
      const answer = await serve(body);
      if (loseAnswers > 0 && (body.update !== undefined || body.replacement !== undefined)) { loseAnswers -= 1; throw new TypeError("Failed to fetch"); }
      return answer;
    } },
    store, online: () => online, draftWaitMs: 0, onText: () => {}, onState: () => {},
  });
  running.push(controller);
  return controller;
}

test("a word typed before live sync has read anything is kept, on the device first", async () => {
  const controller = join();
  controller.changeForHook(`${SAVED} three`);
  void controller.start();
  await wait(800);
  expect(await stored()).toBe(`${SAVED} three`);
  expect(controller.state.text).toBe(`${SAVED} three`);
  expect(onDevice[0]).toContain(" three");
});

test("a save still on its way with some of the same words puts none in twice", async () => {
  const controller = join(`${SAVED} three`);
  controller.changeForHook(`${SAVED} three four`);
  void controller.start();
  await replaceText(bucket, PATH, { expectedEtag: rawEtag, text: `${SAVED} three` });
  await wait(800);
  expect(await stored()).toBe(`${SAVED} three four`);
});

test("the same save landing after live sync's own puts none in twice", async () => {
  const controller = join(`${SAVED} three`);
  controller.changeForHook(`${SAVED} three four`);
  await controller.start();
  await wait(800);
  await replaceText(bucket, PATH, { expectedEtag: rawEtag, text: `${SAVED} three` });
  controller.repairForHook();
  await wait(100);
  expect(await stored()).toBe(`${SAVED} three four`);
  expect(controller.state.text).toBe(`${SAVED} three four`);
});

test("an answer lost on the way puts none in twice", async () => {
  loseAnswers = 1;
  const controller = join();
  controller.changeForHook(`${SAVED} three`);
  await controller.start();
  await wait(100);
  controller.changeForHook(`${SAVED} three four`);
  controller.repairForHook();
  await wait(900);
  controller.repairForHook();
  await wait(100);
  expect(await stored()).toBe(`${SAVED} three four`);
});

test("offline just after joining, then reloaded: every word is there once after reconnecting", async () => {
  online = false;
  const before = join();
  before.changeForHook(`${SAVED} three`);
  await before.start();
  before.changeForHook(`${SAVED} three four`);
  await before.settled();
  before.stop();
  const after = join();
  await after.start();
  expect(after.state.text).toBe(`${SAVED} three four`);
  expect(sent).toHaveLength(0);
  online = true;
  after.repairForHook();
  await wait(800);
  expect(await stored()).toBe(`${SAVED} three four`);
  expect(after.state.text).toBe(`${SAVED} three four`);
});

test("somebody else's edit saved meanwhile is kept, also from a key typed before the page draws it", async () => {
  await replaceText(bucket, PATH, { expectedEtag: etag, text: `# Trip\ntheirs\none two` });
  const controller = join();
  await controller.start();
  expect(controller.state.text).toBe(`# Trip\ntheirs\none two`);
  controller.changeForHook(`${SAVED} three`);
  await wait(400);
  expect(await stored()).toBe(`# Trip\ntheirs\none two three`);
});

test("a word typed before the device's own record is read goes on from that record", async () => {
  const first = join();
  await first.start();
  first.changeForHook(`${SAVED} kept`);
  await wait(400);
  first.stop();
  const again = join();
  again.changeForHook(`${SAVED} late`);
  await again.start();
  await wait(500);
  for (const word of ["kept", "late"]) expect((await stored()).split(word)).toHaveLength(2);
  expect(again.state.text).toBe(await stored());
});
