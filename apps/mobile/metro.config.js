const path = require("node:path");
const { createMetroConfig } = require("@supa-media/metro");

const config = createMetroConfig({
  projectRoot: __dirname,
  sharedPackages: ["@context/shared", "@context/drawings"],
  // Use Sentry's serializer so native and OTA bundles carry debug IDs that
  // match the source maps uploaded during the build.
  withSentry: true,
});

/*
  ── LIBRARIES IN A FILE OF THEIR OWN THAT SURVIVES DEPLOYS (SUPA-272, Instant pages B) ──

  Production deploys 16 to 20 times a day, and every deploy renamed the 2 MB
  entry, so a phone downloaded it again on almost every visit. Two changes keep
  the libraries' part the same file across deploys that change only app code:

  1. Stable module ids. Metro numbers modules in the order it meets them, so
     one new app file renumbers every library after it, and the libraries'
     bytes change with it. Here a module's id is a hash of its path from this
     folder (`stableModuleId`), and the same library at the same version gets the
     same id in every build. Metro also sorts a chunk's modules by id, so the
     order is fixed too.
  2. A vendor chunk. `patches/@expo__metro-config@54.0.17.patch` moves the
     entry's node_modules modules into `__vendor-<hash>.js`, which the HTML loads
     before the entry. Its hash is of its content, so it changes only when a
     library (or the lockfile) does.

  On for the split web build (`EXPO_PUBLIC_CODE_SPLIT=1`, production's), unless
  `EXPO_WEB_VENDOR_CHUNK=0`. Native and unsplit builds are unchanged. It is a
  build layout, so its rollback is a revert of the pull request, not a flag.
*/
const VENDOR_CHUNK = process.env.EXPO_PUBLIC_CODE_SPLIT === "1" && process.env.EXPO_WEB_VENDOR_CHUNK !== "0";
if (VENDOR_CHUNK) {
  process.env.EXPO_WEB_VENDOR_CHUNK = "1";
  const { stableModuleIdFactory } = require("./scripts/stableModuleId.js");
  config.serializer.createModuleIdFactory = () => stableModuleIdFactory(__dirname);
}

// CI exports must read the checkout on disk, not a long-lived parent Watchman
// watch whose cache can still name files from a branch that was just replaced.
if (process.env.CI) config.resolver.useWatchman = false;

/*
  ── ONE DEPENDENCY RESOLVES DIFFERENTLY ON A DEVICE, AND DID NOT RESOLVE ──

  Yjs reaches Web Crypto through `lib0/webcrypto`, whose package exports carry
  a `react-native` condition pointing at a file that requires
  `isomorphic-webcrypto/src/react-native` — a package nothing in this tree
  depends on. So the web bundle built and the native bundles did not:

      Unable to resolve module isomorphic-webcrypto/src/react-native

  Redirected here, for `ios` and `android` only, to a shim over `expo-crypto`.
  The web console keeps lib0's browser build and the platform's real
  `crypto.subtle`; see `shims/lib0-webcrypto.js` for what the shim provides and
  what it deliberately does not.

  Narrow on purpose. This rewrites **one** specifier on **two** platforms, so a
  future resolution failure is still a resolution failure rather than something
  this function quietly absorbed — and `defaultResolver` handles everything
  else, including every other lib0 entry point.
*/
const LIB0_WEBCRYPTO = "lib0/webcrypto";
const NATIVE = new Set(["ios", "android"]);
const shim = path.join(__dirname, "shims", "lib0-webcrypto.js");

const defaultResolver = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === LIB0_WEBCRYPTO && NATIVE.has(platform)) {
    return { type: "sourceFile", filePath: shim };
  }
  // `context.resolveRequest` is Metro's own resolver and is what a config that
  // did not set this field would have used. Calling the captured previous
  // value first keeps any resolver the framework's config installed.
  return defaultResolver
    ? defaultResolver(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
