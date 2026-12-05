import assert from "node:assert/strict";
import test from "node:test";
import { isSimulatedPhone, oneTextPlan } from "./staging-form-wake-one-text.mjs";
import { DEFAULT_PHONE } from "./staging-browser-use-e2e.mjs";

test("no link: start the app link and use the default simulated number", () => {
  assert.deepEqual(oneTextPlan(null), { action: "link", phone: "default" });
  assert.deepEqual(oneTextPlan({}), { action: "link", phone: "default" });
});

test("an already-linked simulated number: one ping, no new link", () => {
  assert.deepEqual(oneTextPlan({ phone: DEFAULT_PHONE }), { action: "ping", phone: "existing" });
  assert.deepEqual(oneTextPlan({ phone: "+14155550123" }), { action: "ping", phone: "existing" });
});

test("a non-simulated number is refused; the plan never says to unlink or send", () => {
  const plan = oneTextPlan({ phone: "+14155551212" });
  assert.equal(plan.action, "refuse");
  assert.equal(plan.reason, "persona_has_non_simulated_number");
});

test("the plan returns no phone digits, only existing or default", () => {
  for (const link of [null, { phone: DEFAULT_PHONE }, { phone: "+14155551212" }]) {
    const plan = oneTextPlan(link);
    assert.equal("phone" in plan, true);
    assert.match(plan.phone, /^(existing|default)$/);
    assert.equal(JSON.stringify(plan).includes("1415555"), false);
  }
});

test("isSimulatedPhone accepts only +1, an area code, then 555-0100 to 555-0199", () => {
  assert.equal(isSimulatedPhone(DEFAULT_PHONE), true);
  assert.equal(isSimulatedPhone("+14155550100"), true);
  assert.equal(isSimulatedPhone("+14155550199"), true);
  assert.equal(isSimulatedPhone("+14155551212"), false);
  assert.equal(isSimulatedPhone("+11205550123"), false);
  assert.equal(isSimulatedPhone(""), false);
  assert.equal(isSimulatedPhone(undefined), false);
});
