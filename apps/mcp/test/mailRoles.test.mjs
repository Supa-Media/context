// Mail to a role (`packages/shared/src/mailRoles.cjs`, agent mail v2 change 8): `role:product` names whoever holds the
// product area now, and a bare role word only when no bot or joined name answers to it. Fake values only.
//
// Sabotage: make `holderOfArea` return a person's handle → "a person-held area names no bot" fails.
import test from "node:test";
import assert from "node:assert/strict";
import mailRoles from "../../../packages/shared/src/mailRoles.cjs";

const { DAY_ONE_ROLES, ROLE_NAMES, roleOf, roleArea, holderOfArea } = mailRoles;

test("the day-one roles are product, devops-lead, ops and finance, each with its area folder", () => {
  assert.deepEqual(ROLE_NAMES, ["product", "devops-lead", "ops", "finance", "cto"]);
  assert.equal(roleOf("Role: CTO"), "cto");
  assert.equal(roleArea("areas", "cto"), null);
  assert.equal(DAY_ONE_ROLES.product, "product");
  assert.equal(DAY_ONE_ROLES["devops-lead"], "devops");
  assert.equal(DAY_ONE_ROLES.ops, "operations");
  assert.equal(DAY_ONE_ROLES.finance, "operations/Finance");
  assert.equal(Object.isFrozen(DAY_ONE_ROLES), true);
});

test("role:name reads as a role, whatever the case, spacing or stray spaces", () => {
  assert.equal(roleOf("role:product"), "product");
  assert.equal(roleOf("Role: Product "), "product");
  assert.equal(roleOf("  role :devops-lead"), "devops-lead");
  assert.equal(roleOf("role:nobody"), null, "an unknown role is no role");
  assert.equal(roleOf("role:"), null);
});

test("a bare role word is a role only when the caller says it is bare", () => {
  assert.equal(roleOf("product"), null, "a bare word is not a role unless asked");
  assert.equal(roleOf("product", { bare: true }), "product");
  assert.equal(roleOf("Finance", { bare: true }), "finance");
  assert.equal(roleOf("tally", { bare: true }), null, "a name that is no role stays a name");
});

test("roleArea joins the Areas root and the role's folder, with trailing slashes stripped", () => {
  assert.equal(roleArea("areas", "product"), "areas/product");
  assert.equal(roleArea("areas/", "finance"), "areas/operations/Finance");
  assert.equal(roleArea("areas//", "ops"), "areas/operations");
  assert.equal(roleArea("areas", "nobody"), null);
});

test("holderOfArea: a bot owner holds the area; a person owner's delegate does, and a person with none holds it for no bot", () => {
  assert.equal(holderOfArea({ owner: "Tally" }), "Tally");
  assert.equal(holderOfArea({ owner: "@ana", delegate: "Quill" }), "Quill");
  assert.equal(holderOfArea({ owner: "@ana", helper: "Quill" }), "Quill", "helper is the delegate's old name");
  assert.equal(holderOfArea({ owner: "@ana" }), null, "a person-held area names no bot");
  assert.equal(holderOfArea({ owner: "tex" }), null, "Tex reads its mail another way");
  assert.equal(holderOfArea({}), null);
  assert.equal(holderOfArea(null), null);
});
