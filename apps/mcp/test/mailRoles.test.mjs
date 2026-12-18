// Mail to a role (`packages/shared/src/mailRoles.cjs`, agent mail v2 change 8): `role:product` names whoever holds the
// product area now, and a bare role word only when no bot or joined name answers to it. Fake values only.
//
// Sabotage: make `holderOfArea` return a person's handle → "a person-held area names no bot" fails.
import test from "node:test";
import assert from "node:assert/strict";
import mailRoles from "../../../packages/shared/src/mailRoles.cjs";

const { roleOf, roleArea, holderOfArea } = mailRoles;
const aliases=["finance=operations/Finance","ops=operations","product=product"];
test("aliases are scoped to supplied data and reject collisions and traversal",()=>{
  assert.equal(roleArea("areas","ops"),null);
  assert.equal(roleArea("areas","ops",["ops=../outside"]),null);
  assert.equal(roleArea("areas","ops",["ops=a","ops=b"]),null);
});

test("role:name reads as a role, whatever the case, spacing or stray spaces", () => {
  assert.equal(roleOf("role:product"), "product");
  assert.equal(roleOf("Role: Product "), "product");
  assert.equal(roleOf("  role :devops-lead"), "devops-lead");
  assert.equal(roleOf("role:new-position"), "new-position", "position IDs are resolved at send time");
  assert.equal(roleOf("role:"), null);
  assert.equal(roleOf("role:../bad"), null);
});

test("a bare role word is a role only when the caller says it is bare", () => {
  assert.equal(roleOf("product"), null, "a bare word is not a role unless asked");
  assert.equal(roleOf("product", { bare: true }), "product");
  assert.equal(roleOf("Finance", { bare: true }), "finance");
  assert.equal(roleOf("tally", { bare: true }), "tally", "the gateway checks names before bare aliases");
});

test("roleArea joins the Areas root and the role's folder, with trailing slashes stripped", () => {
  assert.equal(roleArea("areas", "product", aliases), "areas/product");
  assert.equal(roleArea("areas/", "finance", aliases), "areas/operations/Finance");
  assert.equal(roleArea("areas//", "ops", aliases), "areas/operations");
  assert.equal(roleArea("areas", "nobody", aliases), null);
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
