/**
 * The refresh-behind gate (`src/store/bindingRefresh.js`, SUPA-180): with `BINDING_REFRESH_SPACING=on` a workspace's
 * kept binding is refreshed at most once per spacing per isolate, and not again for a while after a refresh failed.
 * Off, every stale serve refreshes as before.
 * Sabotage: making `mayRefresh` always answer true fails the spacing and backoff tests.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { REFRESH_BACKOFF_MS, REFRESH_SPACING_MS, forgetRefreshes, mayRefresh, refreshEnded } from "../src/store/bindingRefresh.js";

const ON = { BINDING_REFRESH_SPACING: "on" };

test("off by default: every caller may refresh, as before", () => {
  forgetRefreshes();
  for (const env of [{}, { BINDING_REFRESH_SPACING: "off" }, null]) {
    assert.equal(mayRefresh(env, "ws_one", 0), true);
    assert.equal(mayRefresh(env, "ws_one", 0), true);
  }
});

test("on: one refresh per workspace per spacing, and other workspaces are not held up", () => {
  forgetRefreshes();
  assert.equal(mayRefresh(ON, "ws_one", 1000), true);
  assert.equal(mayRefresh(ON, "ws_one", 1001), false, "a second stale serve in the spacing does not ask again");
  assert.equal(mayRefresh(ON, "ws_two", 1001), true, "another workspace has its own slot");
  refreshEnded(ON, "ws_one", true, 1500);
  assert.equal(mayRefresh(ON, "ws_one", 1000 + REFRESH_SPACING_MS - 1), false, "a success does not open the slot early");
  assert.equal(mayRefresh(ON, "ws_one", 1000 + REFRESH_SPACING_MS), true);
});

test("on: after a failed refresh the next waits the backoff", () => {
  forgetRefreshes();
  assert.equal(mayRefresh(ON, "ws_one", 0), true);
  refreshEnded(ON, "ws_one", false, 8000);
  assert.equal(mayRefresh(ON, "ws_one", REFRESH_SPACING_MS + 1), false);
  assert.equal(mayRefresh(ON, "ws_one", 8000 + REFRESH_BACKOFF_MS - 1), false);
  assert.equal(mayRefresh(ON, "ws_one", 8000 + REFRESH_BACKOFF_MS), true);
});

test("on: an unnamed workspace is never held, and the memory stays bounded", () => {
  forgetRefreshes();
  assert.equal(mayRefresh(ON, "", 0), true);
  assert.equal(mayRefresh(ON, undefined, 0), true);
  for (let i = 0; i < 2000; i += 1) mayRefresh(ON, `ws_${i}`, 0);
  // The oldest were forgotten, so they may refresh again; the newest are still spaced.
  assert.equal(mayRefresh(ON, "ws_0", 1), true);
  assert.equal(mayRefresh(ON, "ws_1999", 1), false);
});
