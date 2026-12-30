const path = require("node:path");
const root = path.resolve(__dirname, "../../.."),
  mobile = path.join(root, "apps/mobile"),
  mods = mobile + "/node_modules";
const { HOST_MODULES } = require(mobile + "/sdkHost");
// Exported so `apps/mobile/__tests__/sdkScreens.test.ts` can build with the same options.
const options = {
  entryPoints: [__dirname + "/main.jsx"],
  bundle: true,
  minify: process.env.CONTEXT_DEVICE_BUILD === "1",
  banner: { js: "globalThis.process={env:{NODE_ENV:'production'}};" },
  plugins: [
    {
      name: "case",
      setup(b) {
        // Restrict component substitutions to the offline application.
        b.onResolve(
          {
            filter:
              /\/(SwitcherMenu|MeetingsTabEntry|layout\/slots|desktop-bridge)$/,
          },
          ({ path: spec, importer }) => {
            const from = path.basename(importer);
            if (spec === "./layout/slots" && from === "ConsoleFrame.tsx")
              return { path: path.join(__dirname, "slots.jsx") };
            if (
              spec === "@context/desktop-bridge" &&
              from === "ShellTitleBandView.tsx"
            )
              return { path: path.join(__dirname, "lights.js") };
            if (
              (spec.endsWith("/SwitcherMenu") && spec.startsWith(".")) ||
              (spec === "./MeetingsTabEntry" && from === "AsidePanel.tsx")
            )
              return { path: path.join(__dirname, "device.jsx") };
          },
        );
        b.onResolve(
          {
            filter:
              /[\/](TurnTiming|EncryptionRow|BotHelpers|StarterLine|ReviewPane|PhoneBack|CastChat)$/,
          },
          (a) => ({ path: path.resolve(a.resolveDir, a.path + ".tsx") }),
        );
      },
    },
  ],
  jsx: "automatic",
  outdir: __dirname + "/dist",
  alias: {
    // The controls an app package draws with, as Metro resolves them.
    ...HOST_MODULES,
    "convex/react": __dirname + "/disconnected.js",
    "@convex-dev/auth/react": __dirname + "/disconnected.js",
    "react-native": mods + "/react-native-web",
    "@app": mobile + "/features",
    react: mods + "/react",
    "react-dom": mods + "/react-dom",
  },
  nodePaths: [mods],
  resolveExtensions: [
    ".web.tsx",
    ".web.ts",
    ".web.js",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".json",
  ],
  loader: {
    ".png": "dataurl",
    ".jpg": "dataurl",
    ".ttf": "dataurl",
    ".woff2": "dataurl",
    ".svg": "dataurl",
    ".html": "text",
    ".js": "jsx",
  },
  define: {
    "process.env.NODE_ENV": '"production"',
    __DEV__: "false",
    global: "globalThis",
  },
  logLimit: 0,
  logLevel: "error",
};

if (require.main === module) {
  require("esbuild")
    .build(options)
    .catch(() => process.exit(1));
}

module.exports = { options };
