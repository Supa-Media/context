/**
 * The index a request's store may carry.
 *
 * `store.meaningIndex` is search by meaning's Vectorize index (with the Workers AI binding beside it).
 * Its descriptor comes off `/gateway/binding` as a sibling of the binding and
 * carries a token, so it is **non-enumerable**: a store is spread,
 * shape-logged and handed to helpers, and one `{...store}` must not put a
 * write token in a log line. `null` for absent, partial or malformed, which is
 * the ordinary case and means "off here". The
 * descriptor is read off the response, never out of the binding (`controlPlane/session.js`).
 */

import { attachMeaningIndex } from "./meaning/store.js";

export function attachSearchIndexes(store, { meaningIndex, meaningOn = false }, ai) {
  attachMeaningIndex(store, meaningIndex, ai);
  // The owner's switch, apart from the index's health (`meaning/serve.js` `meaningSearchable`). No token: plain is fine.
  Object.defineProperty(store, "meaningOn", { value: meaningOn === true, enumerable: false, writable: false, configurable: true });
  return store;
}
