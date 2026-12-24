import http from "node:http";import {spawn,spawnSync,execFileSync as X} from "node:child_process";import {createInterface} from "node:readline";
const [,,APP,OUT]=process.argv;const S=ms=>new Promise(r=>setTimeout(r,ms));
let wait=null,job=null,done=null;
http.createServer((q,s)=>{s.setHeader("access-control-allow-origin","*");if(q.url==="/next"){if(job){const j=job;job=null;s.end(j)}else{const t=setTimeout(()=>{wait=null;s.end("")},1500);wait=c=>{clearTimeout(t);wait=null;s.end(c)}}}else{let b="";q.on("data",d=>b+=d);q.on("end",()=>{s.end();done?.(JSON.parse(b))})}}).listen(4891);
const js=c=>new Promise((r,j)=>{const t=setTimeout(()=>j(new Error("no answer: "+c.slice(0,60))),15000);done=v=>{clearTimeout(t);r(v)};if(wait)wait(c);else job=c});
const T=async(n,f)=>{try{console.log("RESULT",n,JSON.stringify(await f()))}catch(e){console.log("RESULT",n,"FAILED",e.message)}};
let app,out="";const start=async()=>{app=spawn(APP,["--user-data-dir="+OUT+"/data","--fake-signals"],{env:{...process.env,CONTEXT_DESKTOP_UI_URL:"http://localhost:4873/e2e-fixture?screen=rail-frame",CONTEXT_DESKTOP_INIT_SCRIPT:process.cwd()+"/tmp-mac/init.js"},stdio:["ignore","pipe","pipe"]});app.stdout.on("data",d=>out+=d);app.stderr.on("data",d=>out+=d);app.on("exit",c=>console.log("app exit",c));await S(6000);try{X("osascript",["-e",`tell application "System Events" to set frontmost of (first process whose unix id is ${app.pid}) to true`],{timeout:15000})}catch(e){console.log("activate",e.message.slice(0,200))}await S(800)};
const hid=spawn(process.cwd()+"/tmp-mac/hid",[],{stdio:["pipe","pipe","inherit"]});const q=[];createInterface({input:hid.stdout}).on("line",l=>l==="ok"?q.shift()?.():console.log("hid",l));
const H=c=>new Promise(r=>{q.push(r);hid.stdin.write(c+"\n")});
const CMD=1048576,OPT=524288;const K={a:0,c:8,v:9,z:6,k:40,e:14,ret:36,g:5,end:119,tab:48,down:125,esc:53};const key=async(k,f=0)=>{await H(`key ${K[k]} ${f}`);await S(60)};
const until=async c=>{for(let i=0;i<50;i++){if(await js("return !!("+c+")"))return true;await S(200)}throw new Error("never: "+c)};
const go=async(p,c)=>{await js(`setTimeout(()=>location.assign(${JSON.stringify(p)}),30)`);await S(1500);await until(c);await S(700)};
const box=(s,i=0)=>js(`const b=document.querySelectorAll(${JSON.stringify(s)})[${i}].getBoundingClientRect();return{x:b.x+b.width/2,y:b.y+b.height/2,l:b.x,w:b.width}`);
let off=[0,0];const cal=async()=>{await js("addEventListener('mousemove',e=>window.__m=[e.clientX,e.clientY],true)");const o=[400,400];await H(`move ${o[0]} ${o[1]}`);await S(200);await H(`move ${o[0]+10} ${o[1]+10}`);await S(300);const m=await js("return window.__m||null");console.log("calibrate",o,m);if(!m)throw new Error("the page hears no pointer");off=[o[0]+10-m[0],o[1]+10-m[1]]};
const mv=(x,y,d)=>H(`${d?"drag":"move"} ${Math.round(x+off[0])} ${Math.round(y+off[1])}`);
const drag=async(a,b)=>{await mv(a.x,a.y);await S(150);await H("down");await S(250);for(let i=1;i<=25;i++){await mv(a.x+(b.x-a.x)*i/25,a.y+(b.y-a.y)*i/25,true);await S(20)}await S(300);await H("up");await S(700)};
const click=async p=>{await mv(p.x,p.y);await S(80);await H("down");await S(40);await H("up");await S(250)};
const shot=n=>{try{X("screencapture",["-x",`${OUT}/${n}.png`],{timeout:15000})}catch(e){console.log("shot",e.message.slice(0,100))}};

const field=t=>js(`return document.querySelector('[data-testid=${t}]')?.value ?? null`);
const rows=()=>js("return document.querySelectorAll('[data-testid^=tex-row-]').length");
const spy=()=>js("window.__k=[];if(!window.__spy){window.__spy=1;for(const t of ['keydown','compositionstart','compositionend'])addEventListener(t,e=>__k.push(t==='keydown'?[e.key,e.keyCode,e.isComposing]:[t,e.data]),true);for(const t of ['dragenter','drop'])addEventListener(t,e=>__k.push([t,[...e.dataTransfer.types].join(),[...e.dataTransfer.files].map(f=>f.name).join()]),true);addEventListener('dragover',e=>setTimeout(()=>{window.__over=[e.defaultPrevented,e.target.className?.toString().slice(0,30)]}),true)}");
const codes={k:40,s:1,n:45,i:34,h:4,o:31,g:5,z:6,w:13,e:14,space:49,ret:36};const press=async w=>{for(const k of w){await H(`key ${codes[k]} 0`);await S(110)}};
const run=(...a)=>{const r=spawnSync(a[0],a.slice(1),{timeout:30000});return (r.stdout+""+r.stderr).trim().slice(0,1500)};
const ime=process.cwd()+"/tmp-mac/ime";const FILE=OUT+"/pick-me.png";
const source=async()=>{const p=spawn(process.cwd()+"/tmp-mac/source",[FILE]);p.stdout.on("data",d=>console.log("source",(d+"").trim()));await S(2500);return p};
const dropAt=async p=>{const from={x:80,y:530};await H(`move ${from.x} ${from.y}`);await S(200);await H("down");await S(250);const to={x:p.x+off[0],y:p.y+off[1]};for(let i=1;i<=30;i++){await H(`drag ${Math.round(from.x+(to.x-from.x)*i/30)} ${Math.round(from.y+(to.y-from.y)*i/30)}`);await S(25)}await S(500);await H("up");await S(1200)};
try{
 await start();await T("up",()=>until("document.querySelectorAll('[draggable=true]').length>5"));await cal();
 await T("service worker",()=>js("const r=await Promise.race([navigator.serviceWorker.register('/sw.js',{scope:'/'}).then(r=>'registered '+r.scope),new Promise(r=>setTimeout(()=>r('no answer'),6000))]).catch(e=>e.name+': '+e.message);await new Promise(r=>setTimeout(r,2500));return [r,(await navigator.serviceWorker.getRegistrations().catch(()=>[])).map(x=>x.active?.state||'not active'),await caches.keys().catch(e=>e.message)]"));
 await go("/e2e-fixture?screen=tex-chat","document.querySelector('[data-testid=tex-input]')");await cal();await spy();shot("a-chat");
 console.log("IMEs\n"+run(ime,"list"));
 for(const [name,ids,keys] of [["japanese",["com.apple.inputmethod.Kotoeri.RomajiTyping","com.apple.inputmethod.Kotoeri.RomajiTyping.Japanese"],"nihongo"],["chinese",["com.apple.inputmethod.SCIM","com.apple.inputmethod.SCIM.ITABC"],"zhongwen"],["chinese2",["com.apple.inputmethod.TCIM","com.apple.inputmethod.TCIM.Pinyin"],"zhongwen"],["korean",["com.apple.inputmethod.Korean","com.apple.inputmethod.Korean.2SetKorean"],"gkszhn"]]){
  await T(name,async()=>{const sent=async()=>[await rows(),await field("tex-input"),(await js("return __k.splice(0)")).map(k=>k.join("/"))];
   let woke=false,tries=0;while(!woke&&tries++<3){console.log(run(ime,"select",...ids));await S(3000);await js("__k.length=0");await click(await box("[data-testid=tex-input]"));await press([keys[0]]);await S(700);woke=(await js("return __k.some(k=>k[1]===229)"));if(!woke){await H("key 51 0");await S(200);console.log(run(ime,"select","com.apple.keylayout.US"))}}
   const at={tries,woke,start:await rows()};await press([...keys.slice(1)]);await S(900);at.typed=await sent();shot("b-"+name);await press(["space"]);await S(900);at.space=await sent();shot("c-"+name);
   for(const n of ["enter1","enter2","enter3"]){await press(["ret"]);await S(900);at[n]=await sent();shot("c-"+name+"-"+n)}
   return at});
 }
 console.log(run(ime,"select","com.apple.keylayout.US"));await S(800);
 await T("dictation",async()=>{await click(await box("[data-testid=tex-input]"));const said=await js("return await new Promise(done=>{const seen=[];const R=window.SpeechRecognition||window.webkitSpeechRecognition;if(!R)return done('no engine');const r=new R();for(const t of ['start','audiostart','error','end','result'])r.addEventListener(t,e=>seen.push(e.error?t+':'+e.error+':'+(e.message||''):t));try{r.start()}catch(e){seen.push(e.name)}setTimeout(()=>{try{r.abort()}catch{};done(seen)},7000)})");const mic=await js("return await navigator.mediaDevices.getUserMedia({audio:true}).then(()=>'granted',e=>e.name)");shot("d-dictation");return {said,mic,alive:app.exitCode===null}});
 await T("mic button",async()=>{const b=await js("const m=[...document.querySelectorAll('[aria-label]')].filter(e=>/dictat|microphone|voice|speak/i.test(e.getAttribute('aria-label')));return m.map(e=>[e.getAttribute('aria-label'),e.getBoundingClientRect().x+e.getBoundingClientRect().width/2,e.getBoundingClientRect().y+e.getBoundingClientRect().height/2])");if(!b.length)return b;const l=b.at(-1);await click({x:l[1],y:l[2]});await S(4000);shot("d-mic");const said=await js("return document.body.innerText.slice(-500)");await key("esc");return [b,said,app.exitCode]});
 await go("/e2e-fixture?screen=tex-chat","document.querySelector('[data-testid=tex-input]')");await cal();
 await T("picker",async()=>{await js("window.__gc=setInterval(()=>{window.__junk=Array.from({length:200},()=>new ArrayBuffer(1<<20))},150)");await click(await box("[data-testid=tex-picture]"));await S(2500);shot("d-open");await key("g",CMD|131072);await S(1200);await H("type "+FILE);await S(900);await press(["ret"]);await S(9000);shot("e-typed");await press(["ret"]);await S(2500);await js("clearInterval(window.__gc);window.__junk=null");shot("f-picked");return js("return [...document.querySelectorAll('[data-testid=tex-thumbs] img,[data-testid^=tex-picked-file]')].length")});
 await key("esc");await S(400);
 await go("/e2e-fixture?screen=agent-mail&at=files","document.querySelector('[data-testid=agent-mail-topics]')");await cal();await click({x:95,y:190});await S(1500);await spy();shot("g-mail");
 const p=await source();
 await T("mail areas",()=>js("return [...document.querySelectorAll('textarea,input,[contenteditable=true],[data-mail-drop]')].map(e=>[e.tagName,e.dataset.testid||'',Object.keys(e.dataset).join()])"));
 await T("drop on mail",async()=>{const t=await js("const e=document.querySelector('textarea[data-testid=agent-mail-words]');if(!e)return null;const b=e.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}");if(!t)return "nowhere to drop";await dropAt(t);shot("h-dropped");return js("return [__k,window.__over||null,location.pathname+location.search,document.body.innerText.includes('pick-me')]")});
 await go("/e2e-fixture?screen=note-page","document.querySelector('.cm-content')");await cal();await spy();
 await T("drop on a note",async()=>{await dropAt(await box(".cm-content .cm-line",4));shot("i-note");return js("return [__k,window.__over||null,location.pathname+location.search,document.querySelector('.cm-content').innerText.length]")});
 await T("drop where nothing takes it",async()=>{await js("__k.length=0");await dropAt({x:120,y:330});await S(1500);shot("j-nowhere");return js("return [__k,window.__over||null,location.href]")});
 p.kill();await T("page errors",()=>js("return __log"));
 await T("offline start",async()=>{await go("/e2e-fixture?screen=rail-frame","document.querySelectorAll('[draggable=true]').length>5");await S(20000);const had=await js("return [!!navigator.serviceWorker.controller,await Promise.all((await caches.keys()).map(async k=>[k,(await (await caches.open(k)).keys()).length]))]");run("sh","-c","kill $(lsof -tiTCP:4873 -sTCP:LISTEN)");app.kill();await S(2000);await start();await S(4000);shot("k-offline");let up=false;try{up=await js("return [location.href,document.querySelectorAll('[draggable=true]').length,navigator.onLine]")}catch(e){up=e.message}return {had,up}});
}catch(e){console.log("STOP",e.stack)}
shot("z-end");app?.kill();console.log("--- app says\n"+out.slice(-1500));process.exit()
