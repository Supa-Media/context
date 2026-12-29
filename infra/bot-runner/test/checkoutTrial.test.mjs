import { giveMore } from "../src/threadMore.mjs";
import errors from "../../../packages/shared/src/botRunErrors.cjs";
import test from "node:test";
import assert from "node:assert/strict";
import { claimTrial, publicTrial } from "../src/checkoutTrial.js";

test("a new authorization archives the failed run exactly once, regardless of output", async () => {
  const now = Date.UTC(2026,11,29,21);
  const who = { workspaceId: "workspace", bot: "ledger", owner: "nora" };
  const trial = { ...who, until: Date.UTC(2026,11,30,12), approval: 2 };
  const old = {id:crypto.randomUUID(), reservedAt:now-14400000, until:trial.until, blocked:true,
    proof:{launched:1,registered:0,removed:0,done:0,concurrent:0,blocked:true}};
  const initial = {checkoutTrial:old, state:"waiting", lastRunAt:old.reservedAt+3000, freedAt:now-60000};
  const map = new Map(Object.entries(initial));
  const storage = {transaction:async cb=>cb({get:k=>map.get(k),put:(k,v)=>map.set(k,v)}),get:k=>map.get(k)};
  for (const other of [null, {}, {...trial,approval:undefined}, {...trial, bot:"other"}, {...trial, workspaceId:"other"}, {...trial, owner:"other"}, {...trial, until:now}, {...trial, until:now+86400001}])
    assert.equal(await claimTrial(storage,who,other,now), null);
  assert.equal(await claimTrial({}, who, trial, now), null);
  assert.equal(await claimTrial(storage,who,trial,trial.until),null);
  assert.equal(await claimTrial(storage,who,trial,now,old.id),null);
  for (const [key,value] of [
    ["run",{}],["state","running"],["state","paused"],["state","finishing"],["lastRunAt",0],
    ["freedAt",now+1],["freedAt",old.reservedAt],["checkoutTrialPrevious",{}],["checkoutTrial",undefined],
    ...[{blocked:false},{id:null},{finished:true},{approval:2},{reservedAt:now-1},{until:1}].map(change=>["checkoutTrial",{...old,...change}])
  ]) {
    map.set(key,value);
    assert.equal(await claimTrial(storage,who,trial,now),null,key);
    map.set(key,initial[key]);
  }
  const id=crypto.randomUUID();
  assert.equal(await claimTrial(storage,who,trial,now,id),trial.until);
  assert.deepEqual(map.get("checkoutTrialPrevious"),old);
  const snap=await trialSnapshot(storage,now);
  assert.equal(snap.id,id);
  assert.equal(snap.approval,2);
  assert.equal(snap.proof,null);
  assert.equal(await claimTrial({...storage},who,trial,now+1),null);
  map.set("checkoutTrial",old);
  assert.equal(await claimTrial(storage,who,trial,now+1),null);
  assert.deepEqual(map.get("checkoutTrialPrevious"),old);
});

test("only bounded counters survive the runner boundary", () => {
  const proof = { launched:2, registered:2, concurrent:2, removed:2, done:2, blocked:false };
  assert.deepEqual(publicTrial({...proof, raw:"private"}), proof);
  for(const change of [{removed:3},{registered:-1},{done:"yes"},{blocked:0},{concurrent:4}])
    assert.equal(publicTrial({...proof,...change}),null);
});

import { admitHelper, createHelperWorktrees, trialMonitor } from "../src/worktrees.mjs";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("two live children in different Git registrations are observed and removal is verified", async t => {
  const base=mkdtempSync(join(tmpdir(),"trial-"));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",args,{cwd:base});
  git("init","-q","repo");
  git("-C","repo","-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","first","--allow-empty");
  const stats={toolFailures:[],failed:0};
  const monitor=trialMonitor(base,stats,Date.now()+60000,()=>true);
  const spaces=[];
  for (const group of [1,2]) {
    const space=await createHelperWorktrees({base,group,tasks:[{step:"code"}],env:{}});
    const child=spawn(process.execPath,["-e","process.stdin.resume()"],{cwd:space.cwd});
    t.after(()=>{ if(child.exitCode===null) child.kill(); });
    await once(child,"spawn");
    spaces.push({space,child});
    await monitor.spawned(space,child);
  }
  assert.equal(stats.trial.concurrent,2);
  for(const {space,child} of spaces){
    const exit=once(child,"exit");
    child.stdin.end();
    await exit;
    assert.equal(await space.cleanup(),true);
    await monitor.finished(space,true);
  }
  assert.deepEqual(publicTrial(stats.trial),{launched:2,registered:2,concurrent:2,removed:2,done:2,blocked:false});
});

test("a missed lease, command failure or expiry permanently stops new trial launches",()=>{
  for (const reason of ["lease","command","expiry","save","setup"]) {
    let visible=true;
    const stats={toolFailures:[],failed:0};
    const monitor=trialMonitor("/tmp",stats,reason==="expiry"?Date.now()-1:Date.now()+60000,()=>visible);
    if(reason==="lease") visible=false;
    if(reason==="command") stats.toolFailures.push({});
    if(reason==="save"||reason==="setup") monitor.block();
    assert.equal(monitor.allowed(),false);
    stats.toolFailures=[];
    visible=true;
    assert.equal(monitor.allowed(),false);
  }
});

import { recordTrial, trialSnapshot } from "../src/checkoutTrial.js";

test("a probe must be fresh, valid and stored before renewal, with no recovery after a gap", async()=>{
  const id=crypto.randomUUID();
  for(const trigger of ["invalid", "timeout", "failed", "end", "expiry","missing","drift","stalled"]){
    let state={id, until:100000};
    const storage={get:async()=>state,put:async(k,v)=>{state=v;}};
    const calls=[];
    const box={exec:async cmd=>{calls.push(cmd[0]);return {exitCode:0}}};
    const run={countId:id};
    const trial={launched:2,registered:2,concurrent:2,removed:2,done:2,blocked:false};
    const poll="executing\nhelpers "+JSON.stringify({trial,trialId:id,trialPulse:100});
    await recordTrial(storage,box,run,poll,false,100);
    assert.equal((await trialSnapshot(storage,101)).active,true);
    assert.deepEqual(calls,["node"]);
    const next={invalid:"\nhelpers {",missing:"",failed:poll.replace("false","true"),drift:poll.replace('"done":2','"done":1').replace('"trialPulse":100','"trialPulse":200')}[trigger]??poll;
    await recordTrial(storage,box,run,next,trigger==="end",({expiry:100000,timeout:70000})[trigger]??200);
    assert.equal((await trialSnapshot(storage,100001)).active,false);
    assert.ok(state.finished||state.blocked,trigger);
    await recordTrial(storage,box,run,poll,false,100002);
    assert.equal(calls.filter(x=>x==="touch"||x==="node").length,1);
  }
});

import { chmodSync, cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { helperAgentsOf, parseResult, resultCommand, trialResult } from "../src/scripts.js";

for (const mode of ["interrupted","mixed-late-failure","silent","mixed","mixed-failed","code-tool","normal", "revoked", "setup", "limit", "missing", "conflict"]) test(mode+" "+(mode === "setup" ? "a failed setup blocks trial helpers" : mode === "revoked" ? "queued helpers cannot start after lease revocation" :
  "the actual supervisor waits for monitoring and verifies both children before cleanup"), async t => {
  const base=mkdtempSync(join(tmpdir(),"trial-pool-"));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const lib=join(base,"lib");
  cpSync(new URL("../src/",import.meta.url),lib,{recursive:true});
  cpSync(join(lib,"work.mjs"),join(lib,"context-work.mjs"));
  const {supervise}=await import(join(lib,"helperPool.mjs"));
  const git=(...args)=>execFileSync("git",args,{cwd:base});
  git("init","-q","repo");
  git("-C","repo","-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","first","--allow-empty");
  const id=crypto.randomUUID();
  const light = join(base,"light-run");
  if (mode==="revoked") {
    writeFileSync(light, '#!/bin/bash\nshift\nunlink "$HELPER_WORKTREE_BASE/trial-$CHECKOUT_TRIAL" 2>/dev/null || true\nexec "$@"\n');
  } else cpSync(join(lib,"heavy-lock.sh"),light);
  chmodSync(light,0o755);
  const settings={LIGHT_RUN:light, HEAVY_LOCK_FILE:join(base,"heavy.lock"), BOX_MEMORY_MIB:"12288",
    HELPER_WORKTREE_BASE:base, HELPER_WORKTREES:"1", CHECKOUT_TRIAL:id, CHECKOUT_UNTIL:String(Date.now()+60000),
    AGENTS:helperAgentsOf("Bot",true,"c.md",true,true), REPOS:"", POOL_DEADLINE_MS:String(Date.now()+45000)};
  if(mode==="interrupted") Object.assign(settings,{COORDINATOR:"1",COORDINATOR_HOME:join(base,"kept"),HELPER_HARNESS:"claude-code"});
  const before={...process.env};
  t.after(()=>{ for(const key of Object.keys(settings)) if(before[key]===undefined) delete process.env[key]; else process.env[key]=before[key]; });
  Object.assign(process.env,settings);
  writeFileSync(join(base,"repos-ready"),"");
  writeFileSync(join(base,"prepare"),mode==="setup"?"setup:1":"ok");
  const script=join(base,"fixture.cjs");
  writeFileSync(script,`
    const fs=require("node:fs");
    const base=process.env.HELPER_WORKTREE_BASE;
    fs.readFileSync(0,"utf8");
    const fault=${JSON.stringify(mode)};
    if(fault==="silent"){process.exitCode=1;return;}
    console.log(JSON.stringify({type:"system",subtype:"init"}));
    if(fault==="interrupted"){
      const first=process.env.HELPER_OF.endsWith(":3");
      if(!first){
        console.log(JSON.stringify({type:"assistant",message:{content:[{type:"tool_use",name:"Read",id:"read"}]}}));
        console.log(JSON.stringify({type:"user",message:{content:[{type:"tool_result",tool_use_id:"read",is_error:true}]}}));
        fs.writeFileSync(base+"/miss","");
      }
      const timer=setInterval(()=>{
        if(!fs.existsSync(base+(first?"/added":"/model-exit")))return;
        clearInterval(timer);
        console.log(JSON.stringify({type:"result",subtype:"success",is_error:false,result:"done"}));
      },50);
      return;
    }
    if((fault.startsWith("mixed")&&!process.env.HELPER_WORKTREE)||fault==="code-tool"){
      console.log(JSON.stringify({type:"assistant",message:{content:[{type:"tool_use",name:"Read",id:"read"}]}}));
      console.log(JSON.stringify({type:"user",message:{content:[{type:"tool_result",tool_use_id:"read",is_error:true,content:"not found"}]}}));
      if(fault==="mixed-late-failure"){
        fs.writeFileSync(base+"/pending-mail","");
        setTimeout(()=>console.log(JSON.stringify({type:"result",subtype:"error",is_error:true})),3000);
        return;
      }
      console.log(JSON.stringify({type:"result",subtype:"success",is_error:fault==="mixed-failed",result:"done"}));
      process.exitCode=0;
      return;
    }
    if(fault==="mixed-late-failure"){console.log(JSON.stringify({type:"result",subtype:"success",is_error:false}));return;}
    fs.writeFileSync(base+"/child-"+process.pid, process.cwd());
    const timer=setInterval(()=>{
      if(fs.readdirSync(base).filter(x=>x.startsWith("child-")).length!==2)return;
      clearInterval(timer);
      setTimeout(()=>{
        const mode=${JSON.stringify(mode)};
        const end={type:"result",subtype:"success",is_error:false,result:"done"};
        if(mode==="conflict") console.log(JSON.stringify({...end,is_error:true}));
        if(mode==="missing" || mode==="limit") delete end.is_error;
        if(mode==="limit") end.subtype="error_max_turns";
        console.log(JSON.stringify(end));
      },500);
    },50);
  `);
  const groups=new Map([1,2].map(group=>[group,[{claim:"x:"+group,kind:"task"}]]));
  const snapshot=()=>{
    if([1,2].every(i=>existsSync(join(base,"helper-"+i+".json")))) writeFileSync(join(base,"model-exit"),"");
    if(mode==="interrupted"){
      if(existsSync(join(base,"miss"))&&existsSync(join(base,"thread-more","3"))&&!existsSync(join(base,"added"))){
        giveMore(base,3,{text:"code",tasks:[{claim:"b:v",step:"code",note:"projects/p/about.md"}]});
        writeFileSync(join(base,"added"),"");
        setTimeout(()=>writeFileSync(join(base,"model-exit"),"0"),1000);
      }
      return new Map([3,4].map(i=>[i,[{claim:i+":v",kind:"mail",note:"inbox/direct.md"}]]));
    }
    if(existsSync(join(base,"pending-mail")))return groups;
    if(mode.startsWith("mixed")&&!existsSync(join(base,"helper-3.json")))return new Map([[3,[{claim:"x:3",kind:"mail"}]]]);
    return groups;
  };
  const job=supervise(base,snapshot,JSON.stringify(process.execPath)+" "+JSON.stringify(script),2,null);
  assert.equal(existsSync(join(base,".helper-worktrees")),false);
  writeFileSync(join(base,"trial-"+id),"");
  const guard=setTimeout(()=>writeFileSync(join(base,"model-exit"),"1"),25000);
  try { await job; } finally { clearTimeout(guard); }
  const result=JSON.parse(readFileSync(join(base,"helper-stats.json")));
  if (["limit","missing","conflict"].includes(mode)) {
    assert.equal(result.trial.blocked,true);
    assert.equal(result.trial.removed,2);
    assert.equal(result.trialReason,"helper-result");
    return;
  }
  if(mode==="interrupted"){
    assert.equal(result.trialReason,"helper-unfinished");
    assert.equal(result.trial.launched,0);
    assert.deepEqual(JSON.parse(readFileSync(join(base,"helper-3.json"))).left,["b:v"]);
    return;
  }
  if(mode==="silent"){
    assert.equal(result.trial.blocked,true);
    assert.equal(result.trial.launched,0);
    assert.equal(result.trialReason,"admitted-no-output");
    return;
  }
  if(mode==="mixed-failed"||mode==="mixed-late-failure"){
    assert.equal(result.trial.blocked,true);
    assert.equal(result.trialReason,"helper-result");
    assert.equal(result.trial.launched,0);
    const denied=result.failures.find(f=>f.detail==="worktree-blocked");
    assert.match(errors.helperFailureLine(denied),/checkout was blocked/);
    return;
  }
  if(mode==="code-tool"){
    assert.equal(result.trial.blocked,true);
    assert.equal(result.trialReason,"tool-failed");
    return;
  }
  if (!["normal","mixed"].includes(mode)) {
    assert.equal(result.trial.blocked,true);
    assert.equal(result.trial.launched,0);
    assert.equal(result.trialReason,mode==="setup"?"prepare-failed":"lease-missing");
    assert.equal(result.failed,2);
    return;
  }
  assert.deepEqual(result.trial,{launched:2,registered:2,concurrent:2,removed:2,done:2,blocked:false});
  const end = {type:"result",subtype:"success",is_error:false};
  writeFileSync(join(base,"model-exit"),"0");
  writeFileSync(join(base,"out.jsonl"),JSON.stringify(end));
  const [shell,flag,cmd] = resultCommand(base);
  const final = parseResult(execFileSync(shell,[flag,cmd.replaceAll("/tmp/botrun",base)],{encoding:"utf8"}));
  assert.equal(final.trialResult.success,true);
  assert.equal(final.trialResult.id,id);
  assert.deepEqual(final.trialResult.proof,result.trial);
  for (const events of [[],[end,null],[{...end,is_error:true}],[{...end,type:"assistant"}]]) {
    assert.equal(trialResult(result,events).success,false);
  }
  if(mode==="mixed"){
    assert.equal(result.started,3);
    assert.equal(result.toolFailures.length,1);
    assert.equal(result.toolFailures[0].outsideCheckout,3);
    for (const outsidePart of [0,2,undefined]) {
      const toolFailures=[{...result.toolFailures[0],outsidePart}];
      assert.equal(trialResult({...result,toolFailures},[end]).success,false);
    }
    for (const scope of [null,1,99]) {
      const toolFailures=[{...result.toolFailures[0],outsideCheckout:scope}];
      assert.equal(trialResult({...result,toolFailures},[end]).success,false);
    }
    assert.equal(result.failed,0);
    return;
  }
  const first = result.details[0];
  assert.ok(trialResult({...result,details:[{...first,parts:2,trialSuccessfulParts:2},result.details[1]]},[end]).success);
  for (const change of [{parts:2},{trialSuccessfulParts:undefined},{parts:0,trialSuccessfulParts:0},{status:"failed"},{worktreeCleanup:"failed"},{group:result.details[1].group}]) {
    const details = [{...first,...change},result.details[1]];
    assert.equal(trialResult({...result,details},[end]).success,false);
  }
  assert.equal(result.failed,0);
  assert.doesNotMatch(git("-C","repo","worktree","list").toString(),/wt-[12]/);
});

test("a new lease is created without following existing links and a known poll failure revokes it",async t=>{
  const { revokeTrial }=await import("../src/checkoutTrial.js");
  const dir=mkdtempSync(join(tmpdir(),"probe-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const id=crypto.randomUUID();
  const run={countId:id};
  let state={id,until:100000};
  const storage={get:async()=>state,put:async(k,v)=>{state=v;}};
  const box={exec:async ([bin,...args])=>{
    const {spawnSync}=await import("node:child_process");
    return {exitCode:spawnSync(bin,args.map(s=>s.replace("/tmp/botrun/",dir+"/"))).status};
  }};
  const sample={launched:2,registered:2,concurrent:2,removed:0,done:0,blocked:false};
  const poll=(trial,trialPulse=100)=>"executing\nhelpers "+JSON.stringify({trial,trialId:id,trialPulse});
  await recordTrial(storage,box,run,poll(sample),false,100);
  assert.ok(existsSync(join(dir,"trial-"+id)));
  await revokeTrial(storage,box,run);
  await recordTrial(storage,box,run,poll(sample,200),false,200);
  assert.equal(existsSync(join(dir,"trial-"+id)),false);
  await recordTrial(storage,box,run,poll({...sample,removed:2,done:2},300),true,300);
  assert.equal(state.proof.removed,2);
  assert.ok(state.blocked&&!state.finished);
});

test("a failed sample write revokes rather than refreshing the previous lease",async()=>{
  const id=crypto.randomUUID();
  let state={id,until:100000};
  let fail=false;
  const storage={get:async()=>state,put:async(k,v)=>{
    if(fail){fail=false;throw new Error("write");}
    state=v;
  }};
  const commands=[];
  const box={exec:async cmd=>{commands.push(cmd[0]);return {exitCode:0}}};
  const trial={launched:0,registered:0,concurrent:0,removed:0,done:0,blocked:false};
  const poll=trialPulse=>"executing\nhelpers "+JSON.stringify({trial,trialId:id,trialPulse});
  await recordTrial(storage,box,{countId:id},poll(10),false,10);
  fail=true;
  await recordTrial(storage,box,{countId:id},poll(30010),false,30010);
  await recordTrial(storage,box,{countId:id},poll(60010),false,60010);
  assert.equal(state.blocked,true);
  assert.deepEqual(commands,["node","bash","bash"]);
});

test("a storage outage before first admission cannot reopen the run after recovery", async t=>{
  const dir=mkdtempSync(join(tmpdir(),"outage-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const id=crypto.randomUUID();
  let state={id,until:100000};
  let offline=true;
  const storage={get:async()=>state,put:async(k,v)=>{
    if(offline) throw new Error("unavailable");
    state=v;
  }};
  const box={exec:async ([bin,...args])=>{
    const {spawnSync}=await import("node:child_process");
    return {exitCode:spawnSync(bin,args.map(s=>s.replace("/tmp/botrun/",dir+"/"))).status};
  }};
  const trial={launched:0,registered:0,concurrent:0,removed:0,done:0,blocked:false};
  const poll=trialPulse=>"executing\nhelpers "+JSON.stringify({trial,trialId:id,trialPulse});
  await recordTrial(storage,box,{countId:id},poll(30000),false,30000);
  offline=false;
  await recordTrial(storage,box,{countId:id},poll(60000),false,60000);
  assert.equal((await trialSnapshot(storage,60001)).active,false);
  assert.equal(state.blocked,true);
  assert.equal(existsSync(join(dir,"trial-"+id)),false);
});

test("final supervisor evidence stays closed while the runner finishes other work",async()=>{
  const id=crypto.randomUUID();
  let state={id,until:500000};
  const storage={get:async()=>state,put:async(k,v)=>{state=v}};
  const calls=[];
  const box={exec:async cmd=>{calls.push(cmd[0]);return {exitCode:0}}};
  const trial={launched:2,registered:2,concurrent:2,removed:2,done:2,blocked:false};
  const poll="executing\nhelpers "+JSON.stringify({trial,trialId:id,trialPulse:1,trialClosed:true});
  await recordTrial(storage,box,{countId:id},poll,false,30000);
  assert.equal(state.blocked,false);
  assert.equal((await trialSnapshot(storage,30001)).active,false);
  await recordTrial(storage,box,{countId:id},poll,true,180000);
  assert.equal(state.exitSeen,true);
  assert.ok(!state.finished);
  assert.equal(state.blocked,false);
  assert.equal(state.proof.done,2);
  assert.ok(!calls.includes("node"));
});

test("poll exit alone cannot certify completion, and final evidence must agree across all stages", async () => {
  const { finishTrial } = await import("../src/checkoutTrial.js");
  const { parseResult } = await import("../src/scripts.js");
  const id = crypto.randomUUID();
  const proof = {launched:2, registered:2, concurrent:2, removed:2, done:2, blocked:false};
  const result = { subtype:"success", is_error:false, modelExit:0, helpers:[2,2,0],
    trialResult:{ id, pulse:400, proof, success:true } };
  const valid = { exit:0, preparation:"ok", stopped:false, lastError:null, result };
  const poll = "0\nhelpers " + JSON.stringify({trial:proof,trialClosed:true,trialPulse:400,trialId:id});
  const rejected = [
    {exit:75}, {preparation:"setup:1"}, {stopped:true}, {lastError:"failure"},
    {result:parseResult("broken")}, {result:null},
    ...[{subtype:null},{is_error:true},{modelExit:1},{helpers:[2,2,1]},{helpers:[1,1,0]},
      {helpers:[2,1,0]},{helpers:[2,2,"0"]},{poolFailed:true},{limited:true},{trialResult:null},
      ...[{id:"other"},{success:false},{pulse:123},{proof:{...proof,removed:1}},{proof:{...proof,concurrent:1}}]
        .map(change=>({trialResult:{...result.trialResult,...change}}))].map(change=>({result:{...result,...change}})),
  ];
  for (const fault of [null,...rejected]) {
    let state={id,until:10000,reservedAt:100};
    const storage={get:async()=>state,put:async(k,v)=>{state=v}};
    const box={exec:async()=>({exitCode:0})};
    await recordTrial(storage,box,{countId:id},poll,true,500);
    assert.equal((await trialSnapshot(storage,501)).finished,false);
    await finishTrial(storage,box,{countId:id},{...valid,...fault},600);
    const snapshot = await trialSnapshot(storage,601);
    assert.equal(snapshot.finished,!fault,JSON.stringify(fault));
    assert.equal(snapshot.blocked,!!fault);
  }
});

test("a final pulse must advance past the latest open observation", async()=>{
  const id=crypto.randomUUID();
  const trial={launched:2,registered:2,concurrent:2,removed:2,done:2,blocked:false};
  const poll=(trialPulse,trialClosed)=>"executing\nhelpers "+JSON.stringify({trial,trialId:id,trialPulse,trialClosed});
  for(const pulse of [100,2000,2001]){
    let state={id,reservedAt:1,until:100000};
    const storage={get:async()=>state,put:async(k,v)=>{state=v}};
    const box={exec:async()=>({exitCode:0})};
    await recordTrial(storage,box,{countId:id},poll(2000,false),false,2000);
    assert.equal(state.blocked,false);
    await recordTrial(storage,box,{countId:id},poll(pulse,true),true,2010);
    assert.equal(state.blocked,pulse<=2000);
  }
});

test("the first supervisor stop survives later revocation, with no free-form output", async()=>{
  const { revokeTrial }=await import("../src/checkoutTrial.js");
  for(const [trigger,expected] of [["command","tool-failed"],["expiry","expired"],["lease","lease-missing"],["private/path","supervisor-blocked"]]){
    const stats={toolFailures:trigger==="command"?[{errorMessage:"private/path"}]:[]};
    const monitor=trialMonitor("/tmp",stats,trigger==="expiry"?1:Date.now()+60000,()=>trigger!=="lease");
    if(trigger==="private/path")monitor.block(trigger);
    assert.equal(monitor.allowed(),false);
    monitor.block("cleanup-error");
    assert.equal(stats.trialReason,expected);
    const id=crypto.randomUUID();
    let state={id,until:100000,reservedAt:1};
    const storage={get:async()=>state,put:async(k,v)=>{state=v}};
    const box={exec:async()=>({exitCode:0})};
    const sample={...stats,trialId:id,trialPulse:100};
    await recordTrial(storage,box,{countId:id},"helpers "+JSON.stringify(sample),false,100);
    await revokeTrial(storage,box,{countId:id},"poll-failed");
    const snap=await trialSnapshot(storage,200);
    assert.equal(snap.reason,expected);
    assert.ok(!JSON.stringify(snap).includes("private"));
  }
});

test("worker reports the precise first failing check and filters untrusted evidence",async()=>{
  const id=crypto.randomUUID();
  const trial={launched:0,registered:0,concurrent:0,removed:0,done:0,blocked:false};
  const sample={trial,trialId:id,trialPulse:100};
  for(const [change,reason] of [
    [{trialPulse:99},"pulse-not-advanced"],[{trialPulse:2000},"pulse-future"],
    [{trialId:"bad"},"sample-identity"],[{trial:null},"sample-invalid"],
    [{trial:{...trial,blocked:true},trialReason:"private/path"},"supervisor-blocked"],
    [null,"sample-missing"],["broken","sample-malformed"],[{},"lease-renew-failed"]
  ]){
    let state={id,until:100000,reservedAt:1,pulse:99,proof:trial};
    const storage={get:async()=>state,put:async(k,v)=>{state=v}};
    const box={exec:async()=>({exitCode:1})};
    const poll=change===null?"":"helpers "+(typeof change==="string"?change:JSON.stringify({...sample,...change}));
    await recordTrial(storage,box,{countId:id},poll,false,100);
    const snap=await trialSnapshot(storage,100);
    assert.equal(snap.blocked,true);
    assert.equal(snap.reason,reason);
    assert.ok(!JSON.stringify(state).includes("private"));
  }
});

test("the saved session retains only a known stop reason", async()=>{
  const {transcriptMarkdown}=await import("../../../packages/shared/src/botTranscript.cjs");
  const note = trialReason => transcriptMarkdown({botName:"Worker",harness:"claude-code",model:"m",
    startedAt:0,endedAt:60000,exit:0,asks:[],events:[],diagnostics:{trialReason}});
  for (const code of ["branch-changed","pulse-not-advanced","helper-result","no-overlap"])
    assert.match(note(code),new RegExp("Worktree check stopped: "+code));
  assert.doesNotMatch(note("private/path"),/private|Worktree check stopped/);
  assert.doesNotMatch(note("private-name"),/private|Worktree check stopped/);
});

test("a transient failed write cannot replace the first failing check",async()=>{
  const id=crypto.randomUUID();
  let state={id,until:1000,reservedAt:1},writes=0;
  const storage={get:async()=>state,put:async(k,v)=>{if(++writes===1)throw Error("private");state=v}};
  const box={exec:async()=>({exitCode:0})};
  const trial={launched:0,registered:0,concurrent:0,removed:0,done:0,blocked:true};
  await recordTrial(storage,box,{countId:id},"helpers "+JSON.stringify({trial,trialId:id,trialPulse:50,trialReason:"tool-failed"}),false,50);
  assert.equal(state.reason,"tool-failed");
});

test("an unavailable store still logs a bounded revocation",async t=>{
  const {revokeTrial}=await import("../src/checkoutTrial.js");
  const messages=[];
  t.mock.method(console,"log",line=>messages.push(line));
  await revokeTrial({get:async()=>{throw Error("private")}},null,{countId:crypto.randomUUID()},"launch-failed");
  assert.match(messages.join(""),/launch-failed/);
  assert.doesNotMatch(messages.join(""),/private/);
});

test("a failed final publish is observable even with no stats",async t=>{
  const {pollCommand}=await import("../src/scripts.js");
  const dir=mkdtempSync(join(tmpdir(),"failed-publish-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,"trial-write-failed"),"private");
  const poll=execFileSync("bash",["-c",pollCommand(true)[2].replaceAll("/tmp/botrun",dir)],{encoding:"utf8"});
  assert.equal(poll.trim(),"trial-write-failed stats-write");
  const id=crypto.randomUUID();
  let state={id,until:1000,reservedAt:1};
  const storage={get:async()=>state,put:async(k,v)=>{state=v}};
  const box={exec:async()=>({exitCode:0})};
  await recordTrial(storage,box,{countId:id},poll,true,50);
  assert.equal(state.reason,"stats-write");
});

test("an older unblocked publication cannot replace the marker's first reason",async()=>{
  const id=crypto.randomUUID(),trial={launched:0,registered:0,concurrent:0,removed:0,done:0,blocked:false};
  let state={id,until:1000,reservedAt:1};
  const storage={get:async()=>state,put:async(k,v)=>{state=v}};
  const box={exec:async()=>({exitCode:0})};
  await recordTrial(storage,box,{countId:id},"trial-write-failed tool-failed\nhelpers "+JSON.stringify({trial,trialId:id,trialPulse:50}),false,50);
  assert.equal(state.reason,"tool-failed");
});

test("the verdict and session are delivered before workspace cleanup",()=>{
  const src=readFileSync(new URL("../src/runner.js",import.meta.url),"utf8");
  const poll=src.slice(src.indexOf("async poll()"),src.indexOf("async transcript("));
  assert.ok(poll.indexOf("await finishTrial(")>0);
  assert.ok(poll.indexOf("await finishTrial(")<poll.indexOf("await this.transcript("));
  assert.ok(poll.indexOf("await this.transcript(")<poll.indexOf("await keepWorkspace("));
});

test("fallback reasons survive torn stats and reject unknown values",async()=>{
  for (const [code,expected] of [["supervisor-blocked","supervisor-blocked"],["tool-failed","tool-failed"],["private/path","stats-write"]]){
    const id=crypto.randomUUID();
    let state={id,until:1000,reservedAt:1};
    const storage={get:async()=>state,put:async(k,v)=>{state=v}};
    const box={exec:async()=>({exitCode:0})};
    await recordTrial(storage,box,{countId:id},"trial-write-failed "+code+"\nhelpers {",true,50);
    assert.equal(state.reason,expected);
    assert.equal(state.blocked,true);
  }
});

test("replaying an identical terminal poll and verdict after a restart is idempotent",async()=>{
  const {finishTrial}=await import("../src/checkoutTrial.js");
  const id=crypto.randomUUID();
  let state={id,until:1000,reservedAt:1};
  const storage={get:async()=>state,put:async(k,v)=>{state=v}};
  const box={exec:async()=>({exitCode:0})};
  const proof={launched:2,registered:2,concurrent:2,removed:2,done:2,blocked:false};
  const poll="0\nhelpers "+JSON.stringify({trial:proof,trialClosed:true,trialPulse:100,trialId:id});
  const terminal={stopped:false,exit:0,preparation:"ok",lastError:null,result:{modelExit:0,subtype:"success",is_error:false,
    helpers:[2,2,0],trialResult:{id,pulse:100,proof,success:true}}};
  for(const now of [110,120,1001]){
    await recordTrial(storage,box,{countId:id},poll,true,now);
    await finishTrial(storage,box,{countId:id},terminal,now);
    assert.equal(state.finished,true);
    assert.equal(state.blocked,false);
  }
  await recordTrial(storage,box,{countId:id},poll.replace('"removed":2','"removed":1'),true,1002);
  assert.equal(state.finished,false);
  assert.equal(state.blocked,true);
});

test("loading the browser environment policy does not pull in session diagnostics",()=>{
  const env=new URL("../../../packages/shared/src/botEnvironment.cjs",import.meta.url);
  execFileSync(process.execPath,["-e",`
    require(process.argv[1]);
    if(Object.keys(require.cache).some(p=>p.endsWith("/botTranscript.cjs")||p.endsWith("/botRunErrors.cjs")))process.exit(1);
    const {scrubSecrets}=require(process.argv[1].replace("botEnvironment","botScrub"));
    if(require(process.argv[1].replace("botEnvironment","botTranscript")).scrubSecrets!==scrubSecrets)process.exit(2);
  `,env.pathname]);
});

test("a queued shell waits for a pending non-code result and rechecks permission",async()=>{
  const {EventEmitter}=await import("node:events");
  for(const outcome of ["go","stop"]){
    let allowed=true;
    const stats={pendingOutside:1};
    const socket=new EventEmitter();
    const writes=[];
    socket.write=value=>writes.push(value);
    const end=new Promise(resolve=>{socket.end=resolve;});
    admitHelper({stdio:[,,,socket],stdout:new EventEmitter()}, {allowed:()=>allowed,block:()=>{}}, process.cwd(), stats);
    socket.emit("data",String(process.pid));
    assert.deepEqual(writes,["wait\n"]);
    allowed=outcome==="go";
    stats.pendingOutside=0;
    assert.equal(await end,outcome+"\n");
  }
});
