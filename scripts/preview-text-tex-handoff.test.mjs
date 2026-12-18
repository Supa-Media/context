import assert from "node:assert/strict";
import { test } from "node:test";
import { appOriginFor, expectedHref, gateEmailFor, oneAccount } from "./preview-text-tex-handoff.mjs";

const PHONE = "+12125550142";

test("the link is the app's own: the stand-in number with the first text typed in", () => {
  assert.equal(expectedHref(), "sms:+15555550100?&body=Hi%20Tex%2C%20I%20just%20signed%20up");
});

test("only that preview's own app is a target", () => {
  assert.equal(appOriginFor({ PREVIEW_NAME: "pr12", PREVIEW_APP_ORIGIN: "https://pr12.preview.context.lc/" }), "https://pr12.preview.context.lc");
  for (const origin of ["https://pr13.preview.context.lc", "https://context.lc", "https://staging.context.lc", "http://pr12.preview.context.lc"]) {
    assert.throws(() => appOriginFor({ PREVIEW_NAME: "pr12", PREVIEW_APP_ORIGIN: origin }));
  }
});

test("one account keeps the number after its first text, and anything else fails", () => {
  const users = [{ _id: "u1", phone: PHONE }];
  const links = [{ userId: "u1", phone: PHONE }];
  assert.equal(oneAccount({ users, links, setups: [] }, PHONE), null);
  assert.match(oneAccount({ users: [...users, { _id: "u2", phone: PHONE }], links, setups: [] }, PHONE), /one account/);
  assert.match(oneAccount({ users, links: [...links, { userId: "u2", phone: PHONE }], setups: [] }, PHONE), /another account/);
  assert.match(oneAccount({ users, links: [], setups: [] }, PHONE), /no texting link/);
  assert.match(oneAccount({ users, links, setups: [{ phone: PHONE }] }, PHONE), /text setup/);
});

test("the email gate gets a reserved example.com address, and only for a fictional number", () => {
  assert.equal(gateEmailFor(PHONE), "text-tex-12125550142@example.com");
  for (const phone of ["+12125551234", "+12125550042", "+447700900123", ""]) assert.throws(() => gateEmailFor(phone));
});
