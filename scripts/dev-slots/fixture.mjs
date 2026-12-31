// Overlay only a disposable build checkout. Never change a PR or an ordinary app export.
import { readFileSync,writeFileSync } from 'node:fs';
if(process.env.GITHUB_ACTIONS!=="true" || !/^dev-[12]$/.test(process.env.SLOT))throw Error('Only a dev-slot build can install this fixture.');
const patch=(f,replacements)=>{
 const path="apps/mobile/features/console/"+f;
 let src=readFileSync(path,"utf8");
 for(const [a,b] of replacements){
   if(src.split(a).length!==2)throw Error("Cannot mount fixture in "+path);
   src=src.replace(a,()=>b);
 }
 writeFileSync(path,src);
};
patch("useDemoConsoleData.ts",[['contexts: DEMO_CONTEXTS,','contexts: DEMO_CONTEXTS.filter(c=>c.id==="ada"),']]);
// The app's gateway endpoint stays the same-origin dev slot in a slot build, so
// the .dev-tools scripts and fixtures reach the local workerd gateway rather
// than a real deployment. No ordinary export is ever patched.
{
 const path="apps/mobile/features/console/placeholderData.ts";
 let src=readFileSync(path,"utf8");
 const from='process.env.EXPO_PUBLIC_MCP_URL ?? "https://mcp.context.lc/mcp"';
 if(src.split(from).length!==2)throw Error("Cannot mount fixture in "+path);
 src=src.replace(from,()=>`process.env.EXPO_PUBLIC_MCP_URL ?? ((globalThis as any).location?.origin?.startsWith("http://127.0.0.1:4910") ? (globalThis as any).location.origin + "/mcp" : "https://mcp.context.lc/mcp")`);
 writeFileSync(path,src);
}
patch("files/useDemoFileBrowser.ts",[
 ['return useStaticFileBrowser(demoTreeFor(contextId), contextId);',`
  const tree=useMemo(()=>{
    const original=demoTreeFor(contextId);
    const notes=(globalThis as any).__devNotes;
    if(!notes)return original;
    const entries=Object.keys(notes).map(path=>({kind:"file" as const,path,name:path,visibility:"private" as const,inherited:"private" as const,exception:false,readOnly:false}));
    return {...original,defaultSelection:"index.md",defaultExpanded:[],notes,listings:{"":{...original.listings[""],entries}}};
  },[contextId]);
  return useStaticFileBrowser(tree,contextId);`],
 ['setDraft: noop,',`setDraft:(text:string)=>{
     if(!selectedPath || !(globalThis as any).__devNotes || !(selectedPath in tree.notes))return;
     const path=selectedPath;
     dispatch({type:"edited",text});
     tree.notes[path]=text;
     const g=globalThis as any;
     g.__devWrites=(g.__devWrites||Promise.resolve()).then(async()=>{
       const reply=await fetch("/__dev/notes",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({path,text})});
       if(!reply.ok)throw Error("Development workspace save failed");
     }).catch((e:Error)=>{console.error(e);g.__devFailed=true;});
   },`]
]);
