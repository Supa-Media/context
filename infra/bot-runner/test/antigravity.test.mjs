import test from 'node:test'
import assert from 'node:assert/strict'
import config from '../../../packages/shared/src/botRunner.cjs'
import errors from '../../../packages/shared/src/botRunErrors.cjs'
const card={runs_on:"cloudflare",harness:"antigravity",billing:"subscription",model:"gemini-4-neon-medium"}
test("unverified Antigravity cannot start Claude",()=>assert.equal(config.runsOnCloudflare(card)&&config.runSettings(card).harness==="claude-code",false))
test("unfamiliar IDs round trip without a default",()=>assert.equal(config.runSettings({...card,model:"Fixture-ID.42"}).model,"Fixture-ID.42"))
test("API billing refused",()=>assert.equal(config.runsOnCloudflare({...card,billing:"anthropic-key"}),false))
test("separate errors use actual harness and hide arbitrary text",()=>{
 const lines=errors.errorLines({...card,exit:75,diagnostics:{modelExit:124,inboxStage:"end",inboxCode:"http-503",message:"private fixture"}}).join("\n")
 assert.match(lines,/503/);assert.doesNotMatch(lines,/private fixture/);assert.match(lines,/Antigravity.*124/)
})
