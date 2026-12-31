import assert from 'node:assert/strict';
import {serve} from './serve.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
const [slot,folder]=process.argv.slice(2), dir=resolve(folder);
const proofFile=join(dir,'revision.json');
const old=await readFile(proofFile,'utf8').then(JSON.parse,e=>e.code==='ENOENT'?null:Promise.reject(e));
if(old)assert.equal(old.slot,slot);
const sha=process.env.HEAD_SHA;
assert.match(sha,/^[0-9a-f]{40}$/);
const open=()=>serve(dir,slot);
const notes=async s=>await (await fetch(s.url+'/__dev/notes')).json();
const save=async(s,text)=>assert.equal((await fetch(s.url+'/__dev/notes',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:'qa.md',text})})).status,200);
const post=async(s,path,body)=>{const r=await fetch(s.url+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json().catch(()=>null)};};
const marker='QA '+slot+' '+sha;
const a=await open();
try{
  assert.ok(a.report.rows>=3,'at least the three base notes');
  assert.equal(a.report.home,'object');
  assert.equal(a.report.synthetic,true);
  const n=await notes(a);
  assert.equal(Object.keys(n).length,3);
  assert.ok(n['index.md'].includes(slot));
  if(old)assert.equal(n['qa.md'],'QA '+slot+' '+old.sha);
  await save(a,marker);
  assert.equal((await fetch(a.url+'/__dev/notes',{headers:{Origin:'https://other.invalid'}})).status,403);
  // The synthetic workspace API reads the same slot workspace through the
  // PR head's real gateway read/write handlers.
  const info=await (await fetch(a.url+'/__dev/workspace')).json();
  assert.equal(info.synthetic,true);
  assert.equal(info.slug,'ada');
  assert.equal(info.folder,'notes');
  const root=await (await fetch(a.url+'/__dev/workspace/listing?path=')).json();
  assert.ok(root.entries.some(e=>e.kind==='folder'&&e.path==='notes'),'notes folder listed');
  const read=await post(a,'/__dev/workspace/read',{path:'index.md'});
  assert.equal(read.status,200);
  assert.ok(read.body.text.includes(slot));
  assert.equal(typeof read.body.etag,'string');
  const conflict=await post(a,'/__dev/workspace/write',{workspaceId:info.workspaceId,path:'qa.md',text:'must not overwrite'});
  assert.equal(conflict.status,409);
  assert.equal(conflict.body.code,'CONFLICT');
  assert.equal(typeof conflict.body.currentEtag,'string');
  console.log(slot,'opened',a.report.rows,'synthetic rows. Previous revision',old?.sha||'first start');
}finally{await a.close();}
const b=await open();
try{
 assert.equal((await notes(b))['qa.md'],marker);
 console.log('Restart preserved the QA note.');
 if(process.env.CHECK_BROWSER==='true'){
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true});
  try{
   const pg=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:"block"});
   await pg.route('**/*',r=>new URL(r.request().url()).origin===b.url?r.continue():r.abort());
   pg.on("pageerror",e=>console.error(String(e).slice(0,200)));
   await pg.goto(b.url+'/e2e-fixture');
   await pg.waitForFunction(slot=>document.body.innerText.includes(slot)||[...document.querySelectorAll('textarea')].some(t=>t.value.includes(slot)),slot,{timeout:35000});
   await pg.screenshot({path:join(dir,'workspace.png')});
   const desktop=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:"block"});
   await desktop.route('**/*',r=>new URL(r.request().url()).origin===b.url?r.continue():r.abort());
   await desktop.goto(b.url+'/e2e-fixture');
   await desktop.waitForFunction(slot=>document.body.innerText.includes(slot)||[...document.querySelectorAll('textarea')].some(t=>t.value.includes(slot)),slot,{timeout:35000});
   console.log('Browser opened the workspace at the PR revision at 390px and 1440px.');
  }finally{await browser.close();}
 }
}finally{await b.close();}
await writeFile(proofFile,JSON.stringify({slot,sha,previous:old?.sha||null}));
