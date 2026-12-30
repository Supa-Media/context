const { buildSync } = require("esbuild");

buildSync({
  absWorkingDir: __dirname,
  entryPoints: ["main.cjs", "consolePreload.js"],
  outdir: "../dist/desktop",
  bundle: true,
  platform: "node",
  external: ["electron"],
});
