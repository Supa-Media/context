// Prints why a .ips crash report says the app died, and the top of the thread that did.
const fs = require("fs");
const [, ...rest] = fs.readFileSync(process.argv[2], "utf8").split("\n");
const r = JSON.parse(rest.join("\n"));
console.log(JSON.stringify({ exception: r.exception, termination: r.termination, asi: r.asi }));
const images = r.usedImages || [];
const show = (frames) => (frames || []).slice(0, 25).forEach((f) => console.log(`  ${(images[f.imageIndex] || {}).name} ${f.symbol || f.imageOffset}`));
if (r.lastExceptionBacktrace) { console.log("last exception:"); show(r.lastExceptionBacktrace); }
console.log("faulting thread:"); show(r.threads[r.faultingThread].frames);
