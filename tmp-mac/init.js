(()=>{ if (top!==self) return; const L=window.__log=[]; addEventListener("error",e=>L.push("ERR "+e.message));addEventListener("unhandledrejection",e=>L.push("REJ "+(e.reason&&e.reason.message||e.reason)));
const U="http://127.0.0.1:4891/";const AF=Object.getPrototypeOf(async function(){}).constructor;
(async()=>{for(;;){try{const r=await fetch(U+"next");const c=await r.text();if(c){let o;try{o=await new AF(c)()}catch(e){o="THROW "+e.message}await fetch(U+"out",{method:"POST",body:JSON.stringify(o===undefined?null:o)})}}catch{await new Promise(r=>setTimeout(r,200))}}})()})();
