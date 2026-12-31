// Full offline exercise of the dev-slot synthetic workspace API against a built
// slot directory. Run against a throwaway copy of a bundle:
//   node scripts/dev-slots/workspace.test.mjs dev-2 /tmp/slot-copy
import assert from 'node:assert/strict';
import {serve} from './serve.mjs';
import {resolve} from 'node:path';
const [slot,folder]=process.argv.slice(2);
if(!/^dev-[12]$/.test(slot)||!folder){console.error('Usage: workspace.test.mjs dev-1|dev-2 <slot directory>');process.exit(2);}
const dir=resolve(folder);
const s=await serve(dir,slot);
const call=async(method,path,body)=>{const r=await fetch(s.url+path,{method,headers:body?{'Content-Type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})});const text=await r.text();let json=null;try{json=JSON.parse(text);}catch{}return {status:r.status,body:json,text};};
try{
 const info=(await call('GET','/__dev/workspace')).body;
 assert.equal(info.synthetic,true);
 assert.equal(info.slug,'ada');
 assert.equal(info.folder,'notes');
 const root=(await call('GET','/__dev/workspace/listing?path=')).body;
 assert.ok(root.entries.some(e=>e.kind==='folder'&&e.path==='notes'));
 const base=await call('POST','/__dev/workspace/read',{path:'index.md'});
 assert.equal(base.status,200);
 assert.equal(typeof base.body.etag,'string');
 // Four simultaneous new notes in one folder, each with its own marker.
 const names=['win-1','win-2','win-3','win-4'];
 const made=await Promise.all(names.map((name,i)=>call('POST','/__dev/workspace/write',{workspaceId:info.workspaceId,path:`notes/${name}.md`,text:`# ${name}\n\nMARK-${name}-${i}\n`})));
 for(const [i,r] of made.entries()){assert.equal(r.status,200,`${names[i]} create: ${r.text}`);assert.equal(r.body.kind,'written');}
 for(const [i,name] of names.entries()){
   const got=await call('POST','/__dev/workspace/read',{path:`notes/${name}.md`});
   assert.equal(got.status,200);
   assert.equal(got.body.text,`# ${name}\n\nMARK-${name}-${i}\n`);
 }
 let listing=(await call('GET','/__dev/workspace/listing?path=notes')).body;
 for(const name of names)assert.ok(listing.entries.some(e=>e.path===`notes/${name}.md`),`${name} listed`);
 // Same untitled name from two windows: one wins, the other gets a real 409.
 const raceTexts=[`# Race\n\nWINNER-1\n`,`# Race\n\nWINNER-2\n`];
 const [first,second]=await Promise.all(raceTexts.map((text)=>call('POST','/__dev/workspace/write',{workspaceId:info.workspaceId,path:'notes/race.md',text})));
 const statuses=[first.status,second.status].sort();
 assert.deepEqual(statuses,[200,409]);
 const loser=[first,second].find(r=>r.status===409);
 assert.equal(loser.body.code,'CONFLICT');
 assert.equal(typeof loser.body.currentEtag,'string');
 const landed=(await call('POST','/__dev/workspace/read',{path:'notes/race.md'})).body;
 assert.equal(landed.text,raceTexts[first.status===200?0:1]);
 // Edit/save with the read etag, then reload.
 const read=await call('POST','/__dev/workspace/read',{path:'notes/win-1.md'});
 const edited=await call('POST','/__dev/workspace/write',{workspaceId:info.workspaceId,path:'notes/win-1.md',text:'# win-1\n\nMARK-win-1-edited\n',expectedEtag:read.body.etag});
 assert.equal(edited.status,200,edited.text);
 assert.equal((await call('POST','/__dev/workspace/read',{path:'notes/win-1.md'})).body.text,'# win-1\n\nMARK-win-1-edited\n');
 // Rename/move, then opening the old name follows to the new one.
 const moved=await call('POST','/__dev/workspace/files/move',{from:'notes/win-2.md',to:'notes/win-2-moved.md'});
 assert.equal(moved.status,200,moved.text);
 assert.equal(moved.body.kind,'moved');
 assert.equal(moved.body.to,'notes/win-2-moved.md');
 const followed=await call('POST','/__dev/workspace/read',{path:'notes/win-2.md'});
 assert.equal(followed.status,200,followed.text);
 assert.equal(followed.body.path,'notes/win-2-moved.md');
 assert.match(followed.body.text,/MARK-win-2/);
 listing=(await call('GET','/__dev/workspace/listing?path=notes')).body;
 assert.ok(listing.entries.some(e=>e.path==='notes/win-2-moved.md'));
 assert.ok(!listing.entries.some(e=>e.path==='notes/win-2.md'));
 // Saving to the old path from a stale editor is a 409, not a silent write.
 const stale=await call('POST','/__dev/workspace/write',{workspaceId:info.workspaceId,path:'notes/win-2.md',text:'# stale\n\nwords\n',expectedEtag:followed.body.etag});
 assert.equal(stale.status,409,stale.text);
 assert.equal(stale.body.code,'CONFLICT');
 assert.equal((await call('POST','/__dev/workspace/read',{path:'notes/win-2-moved.md'})).body.text,followed.body.text);
 // Duplicate-name create over an existing note is a 409 with the current version (a forced Conflict window).
 const conflict=await call('POST','/__dev/workspace/write',{workspaceId:info.workspaceId,path:'notes/win-3.md',text:'# conflict\n\nMARK2\n'});
 assert.equal(conflict.status,409);
 assert.equal(conflict.body.code,'CONFLICT');
 assert.equal(typeof conflict.body.currentEtag,'string');
 assert.match(conflict.body.message,/already exists/);
 // Absent-only create: refusal on a store without conditionalCreate leaves nothing.
 const refused=await call('POST','/__dev/workspace/absent-only',{path:'notes/refused.md',text:'# Refused\n\nnothing\n',capability:false});
 assert.equal(refused.status,409,refused.text);
 assert.equal(refused.body.refused,true);
 assert.equal(refused.body.code,'no_conditional_create');
 assert.match(refused.body.refusal.message,/refused:no_conditional_create/);
 assert.notEqual((await call('POST','/__dev/workspace/read',{path:'notes/refused.md'})).status,200);
 // Absent-only create on a store that can: lands and is readable.
 const allowed=await call('POST','/__dev/workspace/absent-only',{path:'notes/allowed.md',text:'# Allowed\n\nsynthetic day\n',capability:true});
 assert.equal(allowed.status,200,allowed.text);
 assert.equal(allowed.body.wrote,true);
 assert.equal((await call('POST','/__dev/workspace/read',{path:'notes/allowed.md'})).body.text,'# Allowed\n\nsynthetic day\n');
 // The control-plane action bridge answers the real console's file actions.
 const listAction=await call('POST','/__dev/workspace/action',{name:'listFiles',args:{path:'notes'}});
 assert.equal(listAction.status,200);
 assert.ok(listAction.body.entries.some(e=>e.path==='notes/allowed.md'));
 const grant=await call('POST','/__dev/workspace/action',{name:'mintConsoleGrant',args:{}});
 assert.equal(grant.status,200);
 assert.equal(grant.body.accessToken,info.token);
 const rn=await call('POST','/__dev/workspace/action',{name:'readNote',args:{path:'notes/win-2.md'}});
 assert.equal(rn.status,200,rn.text);
 assert.equal(rn.body.path,'notes/win-2-moved.md');
 const missing=await call('POST','/__dev/workspace/action',{name:'readNote',args:{path:'notes/nope.md'}});
 assert.equal(missing.status,404);
 assert.equal(missing.body.code,'FILE_NOT_FOUND');
 console.log(slot,'workspace API: create x4, conflict, edit/reload, move/follow, absent-only refusal, action bridge OK');
 if(process.env.CHECK_BROWSER==='true'){
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true});
  try{
   const phone=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
   const desktop=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
   const p1=await phone.newPage(),p2=await desktop.newPage();
   for(const pg of [p1,p2]){
    await pg.route('**/*',r=>new URL(r.request().url()).origin===s.url?r.continue():r.abort());
    await pg.goto(s.url+'/e2e-fixture');
   }
   const state=await p1.evaluate(async()=>{const r=await fetch('/__dev/workspace/notes');return await r.json();});
   assert.ok(state.notes.some(n=>n.path==='notes/win-2-moved.md'));
   const fromDesktop=await p2.evaluate(async()=>{const r=await fetch('/__dev/workspace/read',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:'notes/allowed.md'})});return {status:r.status,body:await r.json()};});
   assert.equal(fromDesktop.status,200);
   assert.equal(fromDesktop.body.text,'# Allowed\n\nsynthetic day\n');
   await p1.screenshot({path:resolve(dir,'workspace-390.png')});
   await p2.screenshot({path:resolve(dir,'workspace-1440.png')});
   console.log('Two independent browser windows at 390px and 1440px share the slot workspace.');
  }finally{await browser.close();}
 }
}finally{await s.close();}
// A restart keeps the shared workspace's new notes.
const again=await serve(dir,slot);
try{
 const kept=(await (await fetch(again.url+'/__dev/workspace/read',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:'notes/win-4.md'})})).json());
 assert.match(kept.text,/MARK-win-4/);
 console.log('Restart preserved the synthetic workspace notes.');
}finally{await again.close();}
