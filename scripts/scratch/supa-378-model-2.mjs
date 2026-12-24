// SUPA-378: a throwaway model of the brief's design. It is not the fix and nothing imports it.
// V: "pin" follows links to trashed notes, "early" empties the log early; "nopinempty" and "earlynaive" each drop a rule of emptying.
// node scripts/scratch/supa-378-model.mjs [rule to drop, or "full"] [orders] [steps]; SEED=n for other orders.
const variant=process.argv[2]??"full", RUNS=+(process.argv[3]??20000), OPS=+(process.argv[4]??14);
function rng(s){return()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const dir=p=>p.includes("/")?p.slice(0,p.lastIndexOf("/")):"";
const under=(p,f)=>p===f||p.startsWith(f+"/");
const norm=s=>{const o=[];for(const x of s){if(x===".")continue;if(x===".."){if(!o.length)return null;o.pop()}else o.push(x)}return o.join("/")};
const resolve=(txt,place)=>txt.startsWith(".")?norm([...dir(place).split("/").filter(Boolean),...txt.split("/")]):txt;
const rel=(from,to)=>{const f=dir(from).split("/"),t=to.split("/");let i=0;while(i<f.length&&i<t.length-1&&f[i]===t[i])i++;const u=f.length-i;return (u?"../".repeat(u):"./")+t.slice(i).join("/")};
const FOLD=["projects/a","projects/b","projects/a/s","archive/projects/a","archive/projects/b","inbox"],NAMES=["about.md","k.md","t.md"];
const O=new Set((process.env.V??"").split(","));let restoredMarked=0,wrong=0,missed=0,links=0,unsure=0,rewrites=0,wrongRewrites=0,example=null;
for(let run=0;run<RUNS;run++){
  const r=rng(run*7919+(+process.env.SEED||13)),pick=a=>a[Math.floor(r()*a.length)];
  let notes=[],id=0,log=[],seq=0,queue=[],pending=null;const trace=[];
  const at=p=>notes.find(n=>n.path===p);
  const hidden=p=>p.startsWith(".trash/");
  const add=p=>{if(at(p))return;notes.push({id:++id,path:p,links:[],saved:seq,carried:new Map(),pins:new Map(),v:0});trace.push("new "+id+" "+p)};
  const back=(p,since)=>{for(let i=log.length-1;i>=0&&log[i].seq>since;i--)if(log[i].to&&under(p,log[i].to))p=log[i].from+p.slice(log[i].to.length);return p};
  const fwd=(p,since)=>{for(const e of log)if(e.seq>since&&under(p,e.from)){if(!e.to)return null;p=e.to+p.slice(e.from.length)}return p};
  const sinceOf=(n,t)=>n.carried.has(t)?n.carried.get(t):n.saved;
  const meaning=(n,t)=>{const s=sinceOf(n,t);if(s==="unsure")return "unsure";if(n.pins.has(t)){const q=n.pins.get(t);return fwd(q.path,q.seq)}const p=resolve(t,back(n.path,s));if(p===null)return null;return fwd(p,s)};
  const link=(n,target,rooted)=>{ // a person or bot adds a link while editing
    const t=rooted?target.path:rel(n.path,target.path);
    edit(n,t,target.id)};
  function edit(n,t,intended){
    const had=t!==undefined&&n.links.some(l=>l.t===t);
    const c=new Map();for(const l of n.links){const s=sinceOf(n,l.t);if(variant==="no-carry"){if(s==="unsure")c.set(l.t,s)}else if(s!==seq)c.set(l.t,s)}
    if(t!==undefined){if(had){const m=meaning(n,t);if(m!=="unsure"&&m!==at(resolve(t,n.path))?.path)c.set(t,"unsure")}n.links.push({t,id:intended})}
    n.carried=c;n.saved=seq;n.v++;trace.push(`edit ${n.id} ${t??""}`)}
  const move=(from,to)=>{if(from===to||under(to,from)||under(from,to))return;const m=notes.filter(n=>under(n.path,from));if(!m.length||notes.some(n=>under(n.path,to)||under(to,n.path)))return;
    log.push({seq:++seq,from,to});for(const n of m)n.path=to+n.path.slice(from.length);{const orig=hidden(from)?from.split("/").slice(2).join("/"):null;if(!hidden(to)&&orig!==to)queue.push({seq,from,orig,moved:new Set(m.map(n=>n.id))})}trace.push(`move ${from} > ${to}`)};
  const erase=n=>{++seq;if(variant!=="no-erase-log")log.push({seq,from:n.path,to:null});notes=notes.filter(x=>x!==n);queue.push({seq,from:n.path,moved:new Set()});trace.push("erase "+n.id)};
  const empty=()=>{for(const n of notes){const c=new Map(),p=new Map();for(const l of n.links){if(O.has("nopinempty")||(O.has("earlynaive"))){ if(sinceOf(n,l.t)==="unsure")c.set(l.t,"unsure");else if(n.pins.has(l.t)){p.set(l.t,{path:n.pins.get(l.t).path,seq})}continue}
    const m=meaning(n,l.t);if(m==="unsure"||m===null)c.set(l.t,"unsure");else if(hidden(m)&&at(m)){if(O.has("pin"))p.set(l.t,{path:m,seq});else c.set(l.t,"unsure")}else if(resolve(l.t,n.path)!==m)c.set(l.t,"unsure")}
    n.carried=c;n.pins=p;n.saved=seq;n.v++}log=[];queue=[];pending=null;trace.push("empty")};
  const read=()=>{const e=queue[0];if(!e)return;const tip=variant==="commit-tip"?null:seq;const work=[];
    for(const n of notes){const gone=hidden(n.path);if(gone&&variant==="skip-trashed")continue;
      // The index: links as they read from the note's place now, and every note the entry moved.
      if(!e.moved.has(n.id)&&!n.links.some(l=>{const p=resolve(l.t,n.path);return p&&(under(p,e.from)||e.orig&&under(p,e.orig))})&&!n.carried.size&&!n.pins.size)continue;
      const out=n.links.map(l=>{const m=meaning(n,l.t);if(m==="unsure")return{...l,u:1};if(O.has("pin")&&m!==null&&hidden(m)&&at(m))return{...l,pin:m};if(m===null||hidden(m)||!at(m))return{...l,u:1};
        if(resolve(l.t,n.path)===m)return{...l};if(gone)return{...l,u:1};return{t:m,id:l.id,rw:1,ok:at(m).id===l.id}});
      work.push({n,v:n.v,out})}
    pending={e,tip,work};trace.push("repair reads "+e.from)};
  const commit=()=>{if(!pending)return;const{e,tip,work}=pending;pending=null;let again=false;
    for(const{n,v,out}of work){if(!notes.includes(n))continue;if(n.v!==v){again=true;continue}
      const texts=new Map();let clash=new Set();for(const o of out){const k=o.t;const g=o.u?"u":"k";if(variant==="mark-lost"||texts.get(k)!=="u")texts.set(k,g)}
      for(const o of out)if(o.rw){rewrites++;if(!o.ok){wrongRewrites++;example??=`run ${run}: ${trace.join("; ")}`}}
      n.links=out.map(({t,id})=>({t,id}));n.carried=new Map([...texts].filter(([,g])=>g==="u").map(([k])=>[k,"unsure"]));n.saved=tip??seq;n.pins=new Map();const by=new Map();for(const o of out){const w=o.pin??"-";if(by.has(o.t)&&by.get(o.t)!==w)n.carried.set(o.t,"unsure");by.set(o.t,w)}for(const o of out)if(o.pin&&!n.carried.has(o.t))n.pins.set(o.t,{path:o.pin,seq:n.saved});n.v++}
    if(!again){const d=queue.shift();if(variant==="prune-each")log=log.filter(x=>x.seq>d.seq)}if(!queue.length&&variant!=="never-empty")empty()
    trace.push("repair saves "+e.from)};
  for(let i=0;i<5;i++)add(pick(FOLD)+"/"+pick(NAMES));
  for(const n of [...notes])for(let i=0;i<2;i++)link(n,pick(notes),r()<.3);
  for(let i=0;i<OPS;i++){const x=r();
    if(x<.22){const n=pick(notes);move(n.path,pick(FOLD)+"/"+pick(NAMES))}
    else if(x<.42)move(pick(FOLD.slice(0,5)),pick(FOLD.slice(0,5)));
    else if(x<.52&&log.length&&log.at(-1).to)move(log.at(-1).to,log.at(-1).from);
    else if(x<.60)add(pick(FOLD)+"/"+pick(NAMES));
    else if(x<.70)edit(pick(notes));
    else if(x<.78){const v=notes.filter(n=>!hidden(n.path));if(v.length>1)link(pick(v),pick(v),r()<.3)}
    else if(x<.81){const n=pick(notes);if(!hidden(n.path))move(n.path,".trash/"+n.id+"/"+n.path)}
    else if(x<.83&&notes.length>2)erase(pick(notes));
    else if(O.has("early")&&x<.86)empty();else if(pending)commit();else read();
    if(!notes.length)break}
  for(let g=0;(queue.length||pending)&&g<500;g++){if(pending)commit();else read()}
  for(const n of notes){if(hidden(n.path))continue;for(const l of n.links){links++;const t=notes.find(m=>m.id===l.id);const o=at(resolve(l.t,n.path)??"");
    if(n.carried.get(l.t)==="unsure"){unsure++;if(t&&!hidden(t.path)&&(!o||o.id!==l.id))restoredMarked++;continue}
    if(!t||hidden(t.path)){if(o&&o.id!==l.id)globalThis.goneReused=(globalThis.goneReused??0)+1;continue}
    if(!o)missed++;else if(o.id!==l.id){wrong++;(globalThis.ex??=[]).push(`run ${run} n${n.id}@${n.path} [${l.t}] want ${t.id}@${t.path} got ${o.id}@${o.path}: ${trace.join("; ")}`)}}}
}
console.log(JSON.stringify({variant,RUNS,links,rewrites,wrongRewrites,wrong,missed,leftAlone:unsure,markedAndBroken:restoredMarked,goneReused:globalThis.goneReused??0,V:process.env.V}));if(process.argv[5])console.log((globalThis.ex??[]).slice(0,2).join("\n"));

