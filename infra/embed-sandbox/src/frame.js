/**
 * The one document `context-embed` serves: an empty shell that waits for the
 * app to hand it a mock, then writes the mock into itself.
 *
 * Everything that runs in here is untrusted, the shell's own script included
 * once the mock has been written: the mock can replace it, fake its messages
 * or stop them. So nothing the parent decides rests on this script behaving.
 * The parent trusts only what the browser enforces (the iframe's
 * `sandbox="allow-scripts"`, this response's CSP) and checks every message it
 * gets back against a schema it clamps (`apps/mobile/features/console/files/mockFrame/bridge.ts`).
 *
 * What the script is for is the honest case: a mock that works gets resized to
 * its content and keeps a heartbeat, so the app can tell a mock that hung from
 * one that is just quiet.
 *
 * Why the mock arrives by `postMessage` and is written with `document.write`,
 * rather than as an `<iframe srcdoc>` in the app: a `srcdoc` document takes
 * its parent's policy, not ours, and a `<meta>` CSP cannot carry
 * `frame-ancestors` or `sandbox`. Written into this document, the mock runs
 * under this response's headers, which `document.open` keeps.
 *
 * The protocol (version 1). Every message is a plain object with `v: 1` and a
 * `type` starting `context-embed:`:
 *
 *   shell  → parent  ready              the shell is listening
 *   parent → shell   render {id, html, theme?, ground?}
 *                                      the mock, once; later ones are ignored.
 *                                      `theme` is "dark" or "light" (the
 *                                      viewer's app theme, `data-theme` on the
 *                                      page's <html>); `ground: true` paints the
 *                                      page in the app's colours (a device mock)
 *   mock   → parent  size {id, height}  the content's height in CSS pixels
 *   mock   → parent  beat {id}          once a second while the page is alive
 *
 * A later message (the pinned comments of part 3b) is one more `type` on each
 * side; the parent's schema refuses anything it does not list.
 *
 * The browser code is kept as source text, not as functions turned back into
 * text: the bundler that deploys a Worker rewrites function bodies (it wraps
 * them in a `__name` helper the shell does not have), and the CSP has no
 * `'unsafe-eval'` to rebuild them with. The tests run these exact strings.
 */

export const PROTOCOL = 1;
export const PREFIX = "context-embed:";
/** The largest mock the shell will write: a file embed's ceiling, with room. */
export const MAX_HTML_CHARS = 2 * 1024 * 1024;
/**
 * The look kit (`kit.generated.js`, built by `scripts/build-mock-kit.mjs` from
 * the app's own tokens and fonts), written into every mock ahead of its own
 * markup, so a mock's styles come later in the cascade and win over it. Paths
 * on this Worker's own origin: the CSP names it, and nothing else.
 */
export const KIT_CSS_PATH = "/kit/context-ui.css";
export const KIT_JS_PATH = "/kit/context-ui.js";

/**
 * `originAllowed(origin, patterns)`: whether `origin` is one of `patterns`, an
 * exact origin, or one whose host starts with `*.` (one or more labels before
 * the rest) or whose port is `*`: the shapes CSP's `frame-ancestors` takes, so
 * the Worker's one list serves both.
 */
export const ORIGIN_ALLOWED_SOURCE = `function originAllowed(origin, patterns) {
  if (typeof origin !== "string") return false;
  var parsed = /^(https?):\\/\\/([a-z0-9.-]+)(?::(\\d{1,5}))?$/.exec(origin);
  if (parsed === null) return false;
  var port = parsed[3] === undefined ? "" : parsed[3];
  for (var i = 0; i < patterns.length; i += 1) {
    var want = /^(https?):\\/\\/(\\*\\.)?([a-z0-9.-]+)(?::(\\d{1,5}|\\*))?$/.exec(patterns[i]);
    if (want === null || want[1] !== parsed[1]) continue;
    var base = want[3];
    var host = parsed[2];
    var hostOk = want[2] !== undefined ? host.length > base.length + 1 && host.slice(-(base.length + 1)) === "." + base : host === base;
    var portOk = want[4] === "*" ? true : (want[4] === undefined ? "" : want[4]) === port;
    if (hostOk && portOk) return true;
  }
  return false;
}`;

/**
 * `mockScript(parentOrigin, id, protocol, prefix)`, written ahead of the mock:
 * its height and a heartbeat, to the parent origin that handed it over and to
 * no other (`postMessage`'s target, not `*`).
 */
export const MOCK_SCRIPT_SOURCE = `function mockScript(parentOrigin, id, protocol, prefix) {
  var post = function (message) {
    message.v = protocol;
    message.id = id;
    window.parent.postMessage(message, parentOrigin);
  };
  var last = -1;
  var measure = function () {
    // The page's own box: scrollHeight never drops below the frame, so a mock could grow and never shrink.
    var height = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (height !== last) {
      last = height;
      post({ type: prefix + "size", height: height });
    }
  };
  var start = function () {
    measure();
    if (typeof ResizeObserver === "function") new ResizeObserver(measure).observe(document.documentElement);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
  window.addEventListener("load", measure);
  setInterval(function () { post({ type: prefix + "beat" }); }, 1000);
  post({ type: prefix + "beat" });
}`;

/**
 * `shellScript(allowed, protocol, prefix, maxChars, kitCss, kitJs)`: says it is ready, then
 * takes one render from its parent, from an allowed origin, in the schema, and
 * writes the mock (with `mockScript` ahead of it) into this document.
 */
export const SHELL_SCRIPT_SOURCE = `function shellScript(allowed, protocol, prefix, maxChars, kitCss, kitJs) {
  var rendered = false;
  var valid = function (data) {
    return data !== null && typeof data === "object" &&
      data.v === protocol &&
      data.type === prefix + "render" &&
      typeof data.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(data.id) &&
      typeof data.html === "string" && data.html.length <= maxChars &&
      (data.theme === undefined || data.theme === "dark" || data.theme === "light") &&
      (data.ground === undefined || typeof data.ground === "boolean");
  };
  window.addEventListener("message", function (event) {
    if (rendered) return;
    if (event.source !== window.parent) return;
    if (!originAllowed(event.origin, allowed)) return;
    if (!valid(event.data)) return;
    rendered = true;
    var call = "(" + mockScript.toString() + ")(" + [JSON.stringify(event.origin), JSON.stringify(event.data.id), protocol, JSON.stringify(prefix)].join(",") + ")";
    // The page's theme and ground go on its <html> first, so a mock's own <html> tag cannot unset them
    // (a second <html> only adds attributes the first lacks); the kit follows, then the mock.
    var html = '<html data-theme="' + (event.data.theme === "light" ? "light" : "dark") + '"' + (event.data.ground === true ? " data-cx-ground" : "") + ">";
    var kit = '<link rel="stylesheet" href="' + kitCss + '"><scr' + 'ipt src="' + kitJs + '"></scr' + "ipt>";
    document.open();
    document.write("<!doctype html>" + html + kit + "<scr" + "ipt>" + call + "</scr" + "ipt>" + event.data.html);
    document.close();
  });
  window.parent.postMessage({ v: protocol, type: prefix + "ready" }, "*");
}`;

/** The shell's HTML, for an allowed-origin list (already checked by the Worker: `ancestors`). */
export function shellDocument(allowed) {
  const args = [JSON.stringify(allowed), PROTOCOL, JSON.stringify(PREFIX), MAX_HTML_CHARS, JSON.stringify(KIT_CSS_PATH), JSON.stringify(KIT_JS_PATH)].join(",");
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mock</title></head>
<body><script>${ORIGIN_ALLOWED_SOURCE}
${MOCK_SCRIPT_SOURCE}
(${SHELL_SCRIPT_SOURCE})(${args});</script></body></html>
`;
}
