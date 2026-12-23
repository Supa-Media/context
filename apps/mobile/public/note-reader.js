/*
  The note reader: a note shown read-only while the app boots underneath it.

  The router adds `<div id="note-reader" hidden>` and this script to the shell
  at a note's console address (`infra/router/src/noteReader.ts`). With a
  signed-in session on this device, it reads the note through the gateway
  exactly as the app does (`features/console/files/gatewayNoteRead.ts`) and
  draws it over the ground: first the app's own bars, at once, then the words
  (`note-reader-page.js`, `note-reader-text.js`), each where the app will put
  it. The app takes over from `window.__noteReader` and the
  `note-reader:ready` event, and removes the element once its own editor
  shows the note. Any failure, or eight seconds with nothing shown, removes the
  element and leaves the app to open the note as it always has.

  The grant is held in memory only: never stored, never logged.

  Plain, dependency-free and not built: a file served as it is written.
  `infra/router/src/noteReaderScript.test.ts` runs its pure parts.
*/
/* global window, document, localStorage, navigator, fetch, URL, AbortController, Event, atob, setTimeout, clearTimeout */
(function () {
  "use strict";

  var DEADLINE_MS = 8000;
  // Bars with no words to come wait this long for the app's own.
  var FRAME_WAIT_MS = 10000;
  // The app's own bars come with grey lines and no note bar while it reads the note. The reader's stay over those, for
  // at most this long, and go once nothing has been loading for a moment. An editor that shows the note takes them
  // away itself (`noteReaderHandoff.ts`).
  var LOADING_MAX_MS = 6000;
  var REST_MS = 800;
  // A shown note never outstays the app: once the app's bars are there and it has not taken over by then, it goes
  // anyway. On a load so slow that they are not, it waits as long again rather than leaving a blank page.
  var SHOWN_MAX_MS = 20000;
  var JWT_KEY = "__convexAuthJWT";
  // `@convex-dev/auth` keeps the refresh token beside the JWT, and takes a browser lock of this same name around
  // every renewal (`browserMutex`), so the reader and the app never both spend one refresh token.
  var REFRESH_KEY = "__convexAuthRefreshToken";
  var SLUG = /^@?([a-z0-9][a-z0-9-]{0,62})$/;

  /**
   * `{ slug, path }` from the attributes the router put on the element (it
   * decides which addresses are notes, `noteReader.ts`), else `null`.
   */
  function parseAddress(slugValue, pathValue) {
    var match = typeof slugValue === "string" ? SLUG.exec(slugValue.toLowerCase()) : null;
    if (!match || typeof pathValue !== "string") return null;
    var path = pathValue;
    if (path === "" || path.length > 512) return null;
    if (path.charAt(0) === "/" || path.indexOf("\\") !== -1) return null;
    if (path.split("/").some(function (part) { return part === "" || part.charAt(0) === "."; })) return null;
    return { slug: match[1], path: path };
  }

  /** The storage key `@convex-dev/auth` keeps the session's JWT under for `convexUrl`. */
  function jwtKey(convexUrl) {
    return JWT_KEY + "_" + String(convexUrl).replace(/[^a-zA-Z0-9]/g, "");
  }

  /** The storage key `@convex-dev/auth` keeps the session's refresh token under for `convexUrl`. */
  function refreshKey(convexUrl) {
    return REFRESH_KEY + "_" + String(convexUrl).replace(/[^a-zA-Z0-9]/g, "");
  }

  /** The JWT if it is well formed and good for at least another `marginMs`, else `null`. */
  function usableJwt(jwt, nowMs, marginMs) {
    if (typeof jwt !== "string") return null;
    var parts = jwt.split(".");
    if (parts.length !== 3) return null;
    try {
      var b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      var claims = JSON.parse(atob(b64));
      if (!claims || typeof claims.exp !== "number") return null;
      return claims.exp * 1000 > nowMs + (marginMs || 0) ? jwt : null;
    } catch (e) {
      return null;
    }
  }

  /** `POST <origin>/@<slug>/files/read` for the gateway serving `mcpEndpoint` (`noteReadUrl`). */
  function noteReadUrl(mcpEndpoint, slug) {
    var parsed;
    try {
      parsed = new URL(mcpEndpoint);
    } catch (e) {
      return null;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    var named = typeof slug === "string" && /^[a-z0-9][a-z0-9-]*$/.test(slug) ? "/@" + slug : "";
    return parsed.origin + named + "/files/read";
  }

  /** The gateway's answer by the app's rules (`readNoteAnswer`), or `null`. */
  function readNoteAnswer(body) {
    if (!body || typeof body !== "object") return null;
    var b = body;
    if (b.kind !== "file" || typeof b.path !== "string" || typeof b.text !== "string" || typeof b.etag !== "string" || b.etag === "") return null;
    if (typeof b.visibility !== "string" || typeof b.inherited !== "string") return null;
    if (typeof b.exception !== "boolean" || typeof b.readOnly !== "boolean" || typeof b.encrypted !== "boolean") return null;
    var out = { kind: "file", path: b.path, text: b.text, etag: b.etag };
    if (typeof b.rawEtag === "string") out.rawEtag = b.rawEtag;
    if (typeof b.documentId === "string") out.documentId = b.documentId;
    out.visibility = b.visibility;
    out.inherited = b.inherited;
    out.exception = b.exception;
    out.readOnly = b.readOnly || b.encrypted;
    out.encrypted = b.encrypted;
    return out;
  }

  var api = {
    parseAddress: parseAddress,
    jwtKey: jwtKey,
    refreshKey: refreshKey,
    REFRESH_LOCK: REFRESH_KEY,
    usableJwt: usableJwt,
    noteReadUrl: noteReadUrl,
    readNoteAnswer: readNoteAnswer,
  };
  if (typeof module === "object" && module && module.exports) {
    module.exports = api;
    return;
  }

  // ─── In the page ──────────────────────────────────────────────────────────

  var el = document.getElementById("note-reader");
  var page = window.__noteReaderPage;
  var text = window.__noteReaderText;
  // `mail-ahead.js` signs in exactly as this does, on a page with no note to read.
  window.__readerSession = { signedIn: signedIn, convex: convex, post: post };
  if (!el) return;
  var done = false;
  var abort = typeof AbortController === "function" ? new AbortController() : null;

  var startedAt = Date.now();
  /** This page's console, in letters, digits and dashes: the app takes it over with the grant (`useConsoleGrant.ts`). */
  var instanceId = "reader-" + startedAt.toString(36) + "-" + Math.random().toString(36).slice(2);
  var renewed = false;
  var barred = false;
  var openedAt = window.location.pathname;

  /*
    Why the reader stopped, as one fixed word, for the app to count (`noteReaderHandoff.ts`): never an address, a
    path or a token. It is also on <html data-note-reader>, where a person debugging the page can see it.
  */
  function outcome(word) {
    window.__noteReaderOutcome = { outcome: word, ms: Date.now() - startedAt, renewed: renewed };
    try {
      document.documentElement.setAttribute("data-note-reader", word);
    } catch (e) {
      /* The word is only a diagnostic. */
    }
    try {
      window.dispatchEvent(new Event("note-reader:outcome"));
    } catch (e) {
      /* Nobody is listening yet: the app reads the value when it starts. */
    }
  }

  function giveUp(word) {
    if (done) return;
    done = true;
    outcome(typeof word === "string" ? word : "late");
    if (abort) abort.abort();
    leave(word === "no-sign-in" ? 0 : FRAME_WAIT_MS);
  }

  /*
    Bars already on the screen stay until the app's own are there, rather than going out and coming back. Somebody
    with no session, or whom the app has sent to another page, is let through at once, and nothing waits past the limit.
  */
  function leave(waitMs, restMs) {
    var rest = 0;
    if (barred && waitMs > 0 && document.querySelector('[data-testid="app-frame"]')) {
      rest = document.querySelector('[data-testid="note-loading"]') ? 0 : (restMs || 0) + 50;
      waitMs = Math.min(waitMs, LOADING_MAX_MS);
    }
    if (!barred || waitMs <= 0 || window.location.pathname !== openedAt || rest >= REST_MS) {
      if (el.parentNode) el.parentNode.removeChild(el);
      return;
    }
    setTimeout(function () { leave(waitMs - 50, rest); }, 50);
  }

  var deadline = setTimeout(function () { giveUp("late"); }, DEADLINE_MS);

  function post(url, body, token) {
    return fetch(url, {
      method: "POST",
      headers: token ? { authorization: "Bearer " + token, "content-type": "application/json" } : { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: abort ? abort.signal : undefined,
    }).then(function (response) {
      return response.json().then(
        function (json) { return { status: response.status, body: json }; },
        function () { return { status: response.status, body: null }; },
      );
    });
  }

  function convex(convexUrl, kind, path, args, jwt) {
    return post(convexUrl + "/api/" + kind, { path: path, args: args, format: "json" }, jwt).then(function (answer) {
      if (answer.status !== 200 || !answer.body || answer.body.status !== "success") throw new Error("control plane");
      return answer.body.value;
    });
  }

  function stored(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  /*
    A JWT good for another 30 seconds: the stored one, or, when it has expired (it lasts an hour, so every cold
    load after a break), a new one bought with the stored refresh token, exactly as the app would buy it. The
    renewal runs inside the lock the app's own renewal takes, so they queue rather than race: whichever goes second
    finds a JWT that is good and uses it, and the refresh token, which is spent by the renewal, is only ever
    presented once. Both new tokens are written back where the app reads them, before the lock is let go. Anything
    unexpected (no lock to take, no refresh token, a refusal, the stored token changed under us) answers `null`
    and leaves the session to the app untouched: the reader never signs anybody out.
  */
  async function signedIn(convexUrl) {
    var jwt = usableJwt(stored(jwtKey(convexUrl)), Date.now(), 30000);
    if (jwt) return jwt;
    var locks = typeof navigator === "object" && navigator ? navigator.locks : undefined;
    if (!locks || typeof locks.request !== "function") return null;
    return locks.request(REFRESH_KEY, async function () {
      var again = usableJwt(stored(jwtKey(convexUrl)), Date.now(), 30000);
      if (again) return again;
      var refresh = stored(refreshKey(convexUrl));
      if (!refresh || done) return null;
      var answer = await post(convexUrl + "/api/action", { path: "auth:signIn", args: { refreshToken: refresh }, format: "json" }, null);
      var tokens = answer.status === 200 && answer.body && answer.body.status === "success" && answer.body.value ? answer.body.value.tokens : null;
      if (!tokens || typeof tokens.token !== "string" || typeof tokens.refreshToken !== "string") return null;
      if (stored(refreshKey(convexUrl)) !== refresh) return null;
      localStorage.setItem(jwtKey(convexUrl), tokens.token);
      localStorage.setItem(refreshKey(convexUrl), tokens.refreshToken);
      renewed = true;
      return usableJwt(tokens.token, Date.now(), 30000);
    });
  }

  async function run() {
    var address = parseAddress(el.getAttribute("data-slug"), el.getAttribute("data-path"));
    var convexUrl = el.getAttribute("data-convex-url");
    var readUrl = address && noteReadUrl(el.getAttribute("data-mcp-endpoint") || "", address.slug);
    if (!address || !convexUrl || !readUrl) return giveUp("no-address");
    // The bars go up at once for somebody who has a session here, usable or not yet renewed; nobody else sees them.
    address.kind = el.getAttribute("data-kind");
    if (stored(jwtKey(convexUrl)) || stored(refreshKey(convexUrl))) {
      page.drawFrame(el, address, window, text);
      barred = true;
    }
    var jwt = await signedIn(convexUrl);
    if (!jwt) return giveUp("no-sign-in");

    var workspaces = await convex(convexUrl, "query", "functions/workspaces:listMyWorkspaces", {}, jwt);
    var workspace = Array.isArray(workspaces)
      ? workspaces.filter(function (w) { return w && w.slug === address.slug && typeof w.workspaceId === "string"; })[0]
      : null;
    if (!workspace) return giveUp("no-workspace");
    page.setRole(el, workspace.role);
    // Named, as each console's is: a grant minted with no instance is cancelled by the next one with none, and the app
    // asks for one (its activity poll) while this read is still out.
    var mint = { workspaceId: workspace.workspaceId, consoleInstanceId: instanceId };
    var grant = await convex(convexUrl, "action", "functions/agentGrant:mintConsoleGrant", mint, jwt);
    if (!grant || typeof grant.accessToken !== "string" || grant.accessToken === "") return giveUp("no-grant");

    var answer = await post(readUrl, { path: address.path }, grant.accessToken);
    var read = answer.status === 200 ? readNoteAnswer(answer.body) : null;
    if (!read || read.encrypted || done || !el.isConnected) return giveUp("no-read");

    page.drawNote(el, read, text);
    el.setAttribute("data-state", "shown");
    done = true;
    outcome("shown");
    clearTimeout(deadline);
    window.__noteReader = { slug: address.slug, path: address.path, workspaceId: workspace.workspaceId, read: read, grant: grant, consoleInstanceId: instanceId };
    window.dispatchEvent(new Event("note-reader:ready"));
    setTimeout(function () { leave(SHOWN_MAX_MS); }, SHOWN_MAX_MS);
  }

  // The reason is dropped: an error here can carry an address or a token.
  run().catch(function () { giveUp("failed"); });
})();
