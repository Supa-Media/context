const path = require("node:path");
const root = path.resolve(__dirname, "../../.."),
  mobile = path.join(root, "apps/mobile"),
  mods = mobile + "/node_modules";
const esbuild = require("esbuild");
esbuild
  .build({
    entryPoints: [__dirname + "/main.jsx"],
    bundle: true,
    banner: { js: "globalThis.process={env:{NODE_ENV:'production'}};" },
    plugins: [
      {
        name: "case",
        setup(b) {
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
  })
  .catch(() => process.exit(1));
