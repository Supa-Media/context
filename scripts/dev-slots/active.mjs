// Resolve the last successful deployment through Actions. Bot tokens have
// Actions read/write and PR read, without needing repository admin privileges.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {serve} from './serve.mjs';
const repo='Supa-Media/context', ref='driver/shared-preview';
const [slot,mode='info',arg]=process.argv.slice(2);
if(!/^dev-[12]$/.test(slot)||!['info','deploy','open'].includes(mode))throw Error('Usage: active.mjs dev-1|dev-2 info|deploy PR|open [unpacked directory]');
const gh=(...args)=>execFileSync('gh',args,{encoding:'utf8',env:{...process.env,GH_REPO:repo},stdio:['ignore','pipe','pipe']});
const api=url=>JSON.parse(gh('api','repos/'+repo+'/'+url));
if(mode==='deploy'){
 if(!/^[1-9]\d{0,6}$/.test(arg))throw Error('Expected PR number');
 const pr=api('pulls/'+arg);
 if(pr.state!=='open'||pr.head.repo?.full_name!==repo||pr.base.ref!=='main')throw Error('Open same-repository pull request into main required');
 gh('workflow','run','browser.yml','--ref',ref,'-f','slot='+slot,'-f','pr='+arg);
 console.log('Requested',slot,'PR',arg,'at',pr.head.sha,'— verify this revision using info before testing.');
 process.exit(0);
}
async function active(){
 const runs=api('actions/workflows/browser.yml/runs?branch='+encodeURIComponent(ref)+'&event=workflow_dispatch&status=success&per_page=50').workflow_runs;
 for(const run of runs){
   const list=api('actions/runs/'+run.id+'/artifacts').artifacts;
   const a=list.find(item=>item.name.startsWith(slot+'-pr'));
   if(!a)continue;
   const parts=a.name.match(/^dev-[12]-pr([1-9]\d*)-([0-9a-f]{40})$/);
   if(!parts||a.expired)throw Error('Unavailable artifact. Redeploy this slot.');
   return {run:run.id,pr:parts[1],sha:parts[2],name:a.name,url:run.html_url+'/artifacts/'+a.id};
 }
 throw Error('No successful deployment found in the last 50 builds. Check the slot on GitHub.');
}
const latest=await active();
console.log(slot,'PR',latest.pr,latest.sha,latest.url);
if(mode==='open'){
 const dir=arg||mkdtempSync(join(tmpdir(),slot+'-'));
 if(!arg)try{gh('run','download',String(latest.run),'--name',latest.name,'--dir',dir);}
 catch{throw Error('Could not download the artifact. Unpack it from the URL above and pass its path after open.');}
 const receipt=JSON.parse(readFileSync(join(dir,'revision.json'),'utf8'));
 if(receipt.slot!==slot||receipt.sha!==latest.sha)throw Error('Wrong slot or revision');
 const local=await serve(dir,slot);
 console.log(local.url+'/e2e-fixture','local data in',dir);
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await local.close();process.exit(0);});
}
