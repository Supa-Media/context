/**
 * The gateway's side of a background job. A job's object (`TexJob`) is Tex's Worker's, in Tex's own repository, and so is
 * everything it does: its birth, its alarm, its passes and its unborn guard moved there with it, and are tested there.
 * What stays here is what the gateway must not do: it exports no job object (so no live Tex object is bound to this
 * Worker, in any environment, previews included: `src/index.js`), and its `TexTexts` entrypoint answers no job call.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import * as gatewayModule from "../src/index.js";

const { TexTexts } = gatewayModule;

const JOB = "a1b2c3d4-e5f6";
const NAME = `job:${JOB}`;

describe("the gateway holds no job object", () => {
  it("exports no TexJob and no LabJob, so no live Tex object is bound to this Worker", () => {
    assert.equal(gatewayModule.TexJob, undefined);
    assert.equal(gatewayModule.LabJob, undefined);
  });

  it("answers a job call on the texting entrypoint as a route it does not have, and reaches no job object", async () => {
    const request = new Request("https://job/texts/job-call/job-nodes", { method: "GET", headers: { "x-inbox-name": NAME } });
    const response = await TexTexts.fetch(request, {}, undefined);
    assert.equal(response.status, 404);
    assert.notEqual((await response.text()).includes('"here"'), true, "no job object answered");
  });
});
