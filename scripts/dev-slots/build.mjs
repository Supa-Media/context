// The PR supplies the workspace class. This job runs with no deployment secrets.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve,basename} from 'node:path';
const fromApp=createRequire(resolve("apps/mcp/package.json"));
const {build}=createRequire(fromApp.resolve("wrangler/package.json"))("esbuild");
const root=process.cwd();
const wasm=[];
const output=await build({
  stdin:{contents:readFileSync(new URL('./worker.entry',import.meta.url),'utf8'),resolveDir:root,loader:"js"},
  write:false,bundle:true,platform:"node",format:"esm",external:["cloudflare:*","node:*"],logLevel:"silent",
  conditions:["workerd","worker"],define:{"import.meta.url":'"file:///gateway/index.js"'},
  plugins:[{name:"wasm-modules",setup(b){
    b.onResolve({filter:/\.wasm$/},args=>{
      const path=resolve(args.resolveDir,args.path);
      if(!wasm.includes(path)) wasm.push(path);
      return {path:"./"+basename(path),external:true};
    });
  }}],
});
const dir=resolve(process.argv[2]||"dev-build");
mkdirSync(dir,{recursive:true});
writeFileSync(resolve(dir,"worker.mjs"),output.outputFiles[0].contents);
for(const path of wasm)writeFileSync(resolve(dir,basename(path)),readFileSync(path));
