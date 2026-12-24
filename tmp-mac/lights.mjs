// Where the window buttons are, from the outside: a picture of the screen after launch, resize, zoom and full screen.
import {spawn,execFileSync as X} from "node:child_process";const [,,APP,OUT,TAG]=process.argv;const S=ms=>new Promise(r=>setTimeout(r,ms));
const app=spawn(APP,[`--user-data-dir=${OUT}/data-${TAG}`,"--fake-signals"],{env:{...process.env,CONTEXT_DESKTOP_UI_URL:"http://localhost:4873/e2e-fixture?screen=rail-frame"},stdio:"inherit"});
const hid=spawn(process.cwd()+"/tmp-mac/hid",[],{stdio:["pipe","inherit","inherit"]});const H=async c=>{hid.stdin.write(c+"\n");await S(60)};
const bounds=()=>X(process.cwd()+"/tmp-mac/bounds",[String(app.pid)]).toString().trim();
const shot=async n=>{X("screencapture",["-x",`${OUT}/${TAG}-${n}.png`]);console.log("RESULT",TAG,n,bounds())};
await S(20000);await shot("launch");let [x,y,w,h]=bounds().split(" ").map(Number);
await H(`move ${x+w-2} ${y+h-2}`);await S(300);await H("down");for(let i=1;i<=20;i++)await H(`drag ${x+w-2-i*4} ${y+h-2-i*5}`);await H("up");await S(1500);await shot("resized");
await H("key 3 1310720");await S(4000);await shot("full");await H("key 3 1310720");await S(4000);await shot("back");
app.kill();hid.kill();await S(800);process.exit(0);
