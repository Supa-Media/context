/**
 * The sheet cache's heap budget. Everything it keeps lives for the isolate's whole life, beside every request the
 * isolate serves, so its cap is a standing share of 128 MB. At an 8M-character cap a busy isolate carried about 45 MB of
 * parsed sheets before any call started, and ordinary writes died with it (2026-12-05). This holds the kept heap, not
 * just the character count, because a parsed sheet costs several times its text.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { forgetSheets, sheetCacheFor, sheetsKept, SHEET_CACHE_CHARS } from "../src/data/sheetCache.js";
import { parseSheet } from "../src/sheets/csv.js";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc");
const settle = () => { gc(); gc(); };

/** A fake synced sheet of about `size` characters, the shape of a mail metrics export. */
function fakeSheet(size, seed) {
  let csv = "id,day,sender,filed,refused,would_refuse,fixed,again\n";
  for (let n = 0; csv.length < size; n++) csv += `${seed}-${n},2026-12-0${(n % 9) + 1},bot-${n % 30},${n % 7},${n % 3},${n % 5},${n % 2},0\n`;
  return csv;
}

test("the sheets an isolate keeps hold at most 10 MB of heap, however many large ones it reads", () => {
  forgetSheets();
  settle();
  const before = process.memoryUsage().heapUsed;
  const cache = sheetCacheFor("ws-budget");
  for (let s = 0; s < 4; s++) {
    const csv = fakeSheet(900 * 1024, s);
    cache.set(`data/s${s}.csv`, `e${s}`, parseSheet(csv), csv.length);
  }
  settle();
  const keptMb = (process.memoryUsage().heapUsed - before) / 1048576;
  assert.ok(sheetsKept() >= 1, "the newest sheet is still kept, so the Areas page still parses it once");
  assert.ok(keptMb < 10, `the cache kept ${keptMb.toFixed(1)} MB of heap`);
  forgetSheets();
});

test("a sheet over the cap is read each time rather than kept", () => {
  forgetSheets();
  const cache = sheetCacheFor("ws-budget");
  const csv = fakeSheet(SHEET_CACHE_CHARS + 1024, 9);
  cache.set("data/big.csv", "e", parseSheet(csv), csv.length);
  assert.equal(sheetsKept(), 0);
  assert.equal(cache.get("data/big.csv", "e"), undefined);
});
