/*
  The note reader: a note shown read-only while the app boots underneath it.

  The router adds `<div id="note-reader" hidden>` and this script to the shell
  at a note's console address (`infra/router/src/noteReader.ts`). With a
  signed-in session on this device, it reads the note through the gateway
  exactly as the app does (`features/console/files/gatewayNoteRead.ts`) and
  draws it over the ground. The app takes over from `window.__noteReader` and
  the `note-reader:ready` event, and removes the element once its own editor
  shows the note. Any failure, or eight seconds with nothing shown, removes the
  element and leaves the app to open the note as it always has.

  The grant is held in memory only: never stored, never logged. Every piece of
  the note is escaped; no HTML in a note reaches the page.

  Plain, dependency-free and not built: a file served as it is written.
  `infra/router/src/noteReaderScript.test.ts` runs its pure parts.
*/
/* global window, document, localStorage, navigator, fetch, URL, AbortController, Event, atob, setTimeout, clearTimeout */
(function () {
  "use strict";

  var DEADLINE_MS = 8000;
  // A shown note never outstays the app: if the app has not taken over by then, it goes anyway.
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

  function escapeHtml(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  /** A link target allowed through: http(s), mailto, or a relative address with no scheme. */
  function safeHref(href) {
    var h = String(href).trim();
    // A control character before a scheme is dropped by the browser, so `\u0001javascript:` would run.
    // eslint-disable-next-line no-control-regex -- a placeholder and a guard, never a note's own text
    if (/[\u0000-\u001f\u007f]/.test(h)) return null;
    if (/^(https?:|mailto:)/i.test(h)) return h;
    if (/^[a-z][a-z0-9+.-]*:/i.test(h) || /^\/\//.test(h)) return null;
    return h;
  }

  /** Inline Markdown, escaped first: code and links are set aside so no later rule reaches inside them. */
  function inline(raw) {
    var held = [];
    function hold(html) {
      held.push(html);
      return "\u0000" + (held.length - 1) + "\u0000";
    }
    // eslint-disable-next-line no-control-regex -- a placeholder and a guard, never a note's own text
    var text = String(raw).replace(/\u0000/g, "");
    text = text.replace(/`([^`]+)`/g, function (_, code) { return hold("<code>" + escapeHtml(code) + "</code>"); });
    text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, function (_, target, label) {
      return hold('<span class="nr-wiki">' + escapeHtml(label || target) + "</span>");
    });
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, label, href) {
      var safe = safeHref(href);
      return hold(safe === null ? escapeHtml(label) : '<a href="' + escapeHtml(safe) + '" rel="noopener noreferrer" target="_blank">' + escapeHtml(label) + "</a>");
    });
    text = escapeHtml(text);
    text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/__([^_]+)__/g, "<strong>$1</strong>");
    text = text.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>").replace(/(^|[^\w])_([^_\s][^_]*)_(?!\w)/g, "$1<em>$2</em>");
    text = text.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    // eslint-disable-next-line no-control-regex -- a placeholder and a guard, never a note's own text
    return text.replace(/\u0000(\d+)\u0000/g, function (_, i) { return held[Number(i)]; });
  }

  /** The note's Markdown without its front matter. */
  function withoutFrontMatter(markdown) {
    var text = String(markdown).replace(/\r\n/g, "\n");
    if (text.indexOf("---\n") !== 0) return text;
    var end = text.indexOf("\n---", 4);
    if (end === -1) return text;
    var after = text.indexOf("\n", end + 4);
    return after === -1 ? "" : text.slice(after + 1);
  }

  var BLOCK_START = /^(#{1,6}\s|```|~~~|>|\s*[-*+]\s|\s*\d+[.)]\s|(-{3,}|\*{3,}|_{3,})\s*$)/;

  /** A small, safe Markdown to HTML: everything escaped, no raw HTML through. */
  function markdownToHtml(markdown) {
    var lines = withoutFrontMatter(markdown).split("\n");
    var out = [];
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      if (line.trim() === "") { i += 1; continue; }
      var fence = /^(```|~~~)/.exec(line);
      if (fence) {
        var code = [];
        i += 1;
        while (i < lines.length && lines[i].indexOf(fence[1]) !== 0) { code.push(lines[i]); i += 1; }
        i += 1;
        out.push("<pre><code>" + escapeHtml(code.join("\n")) + "</code></pre>");
        continue;
      }
      var heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (heading) {
        var level = heading[1].length;
        out.push("<h" + level + ">" + inline(heading[2]) + "</h" + level + ">");
        i += 1;
        continue;
      }
      if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push("<hr>"); i += 1; continue; }
      if (/^>/.test(line)) {
        var quote = [];
        while (i < lines.length && /^>/.test(lines[i])) { quote.push(lines[i].replace(/^>\s?/, "")); i += 1; }
        out.push("<blockquote>" + markdownToHtml(quote.join("\n")) + "</blockquote>");
        continue;
      }
      var listKind = /^\s*[-*+]\s/.test(line) ? "ul" : /^\s*\d+[.)]\s/.test(line) ? "ol" : null;
      if (listKind) {
        var marker = listKind === "ul" ? /^\s*[-*+]\s+/ : /^\s*\d+[.)]\s+/;
        var items = [];
        while (i < lines.length && marker.test(lines[i])) {
          var item = lines[i].replace(marker, "");
          var task = /^\[([ xX])\]\s+/.exec(item);
          items.push(
            task
              ? '<li class="nr-task"><span class="nr-box">' + (task[1] === " " ? "\u2610" : "\u2611") + "</span> " + inline(item.slice(task[0].length)) + "</li>"
              : "<li>" + inline(item) + "</li>",
          );
          i += 1;
        }
        out.push("<" + listKind + ">" + items.join("") + "</" + listKind + ">");
        continue;
      }
      var para = [];
      while (i < lines.length && lines[i].trim() !== "" && (para.length === 0 || !BLOCK_START.test(lines[i]))) { para.push(lines[i]); i += 1; }
      out.push("<p>" + inline(para.join(" ")) + "</p>");
    }
    return out.join("\n");
  }

  /** The title the page shows: the file's name without its extension. */
  function titleFor(path) {
    var name = String(path).split("/").pop() || "";
    var dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(0, dot) : name;
  }

  var api = {
    parseAddress: parseAddress,
    jwtKey: jwtKey,
    refreshKey: refreshKey,
    REFRESH_LOCK: REFRESH_KEY,
    usableJwt: usableJwt,
    noteReadUrl: noteReadUrl,
    readNoteAnswer: readNoteAnswer,
    escapeHtml: escapeHtml,
    markdownToHtml: markdownToHtml,
    titleFor: titleFor,
  };
  if (typeof module === "object" && module && module.exports) {
    module.exports = api;
    return;
  }

  // ─── In the page ──────────────────────────────────────────────────────────

  var el = document.getElementById("note-reader");
  if (!el) return;
  var done = false;
  var abort = typeof AbortController === "function" ? new AbortController() : null;

  var startedAt = Date.now();
  var renewed = false;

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
    if (el.parentNode) el.parentNode.removeChild(el);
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

  function stylesheet() {
    var ground = document.getElementById("context-ground");
    var style = document.createElement("style");
    if (ground && ground.nonce) style.nonce = ground.nonce;
    style.textContent =
      "#note-reader{position:fixed;inset:0;z-index:2147483000;overflow:auto;-webkit-overflow-scrolling:touch;" +
      "background:#FFFDF9;color:#1A1714;font-family:Libron,ui-serif,Georgia,serif;font-size:16px;line-height:24px}" +
      "html[data-appearance=dark] #note-reader{background:#100F0E;color:#EDE8E0}" +
      "@media (prefers-color-scheme:dark){html:not([data-appearance=light]) #note-reader{background:#100F0E;color:#EDE8E0}}" +
      "#note-reader .nr-page{max-width:40em;margin:0 auto;padding:14px 16px 32px}" +
      "@media (max-width:879.98px) and (pointer:coarse){#note-reader .nr-page{padding:8px 24px 32px;line-height:1.5}#note-reader .nr-title{font-size:28px}}" +
      "#note-reader .nr-title{font-size:32px;line-height:1.2;letter-spacing:-0.015em;font-weight:600;margin:16px 0 12px}" +
      "#note-reader h1{font-size:1.6em}#note-reader h2{font-size:1.35em}#note-reader h3{font-size:1.15em}" +
      "#note-reader h1,#note-reader h2,#note-reader h3,#note-reader h4,#note-reader h5,#note-reader h6{line-height:1.3;font-weight:600;margin:1.2em 0 .4em}" +
      "#note-reader p,#note-reader ul,#note-reader ol,#note-reader blockquote,#note-reader pre{margin:0 0 .75em}" +
      "#note-reader ul,#note-reader ol{padding-left:1.4em}#note-reader li.nr-task{list-style:none;margin-left:-1.4em}" +
      "#note-reader a{color:#2A45CF}html[data-appearance=dark] #note-reader a{color:#8A9BF2}" +
      "@media (prefers-color-scheme:dark){html:not([data-appearance=light]) #note-reader a{color:#8A9BF2}}" +
      "#note-reader code,#note-reader pre{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:.875em}" +
      "#note-reader pre{overflow-x:auto;padding:12px;border-radius:6px;background:rgba(127,127,127,.1)}" +
      "#note-reader blockquote{border-left:3px solid rgba(127,127,127,.35);padding-left:12px;opacity:.85}" +
      "#note-reader hr{border:0;border-top:1px solid rgba(127,127,127,.3);margin:1.5em 0}";
    return style;
  }

  function show(address, read) {
    var body = markdownToHtml(read.text);
    var startsWithTitle = /^<h1>/.test(body);
    el.innerHTML =
      '<article class="nr-page" aria-label="' + escapeHtml(titleFor(read.path)) + '">' +
      (startsWithTitle ? "" : '<h1 class="nr-title">' + escapeHtml(titleFor(read.path)) + "</h1>") +
      body.replace(/^<h1>/, '<h1 class="nr-title">') +
      "</article>";
    el.insertBefore(stylesheet(), el.firstChild);
    el.removeAttribute("hidden");
    el.setAttribute("data-state", "shown");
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
    var jwt = await signedIn(convexUrl);
    if (!jwt) return giveUp("no-sign-in");

    var workspaces = await convex(convexUrl, "query", "functions/workspaces:listMyWorkspaces", {}, jwt);
    var workspace = Array.isArray(workspaces)
      ? workspaces.filter(function (w) { return w && w.slug === address.slug && typeof w.workspaceId === "string"; })[0]
      : null;
    if (!workspace) return giveUp("no-workspace");
    var grant = await convex(convexUrl, "action", "functions/agentGrant:mintConsoleGrant", { workspaceId: workspace.workspaceId }, jwt);
    if (!grant || typeof grant.accessToken !== "string" || grant.accessToken === "") return giveUp("no-grant");

    var answer = await post(readUrl, { path: address.path }, grant.accessToken);
    var read = answer.status === 200 ? readNoteAnswer(answer.body) : null;
    if (!read || read.encrypted || done || !el.isConnected) return giveUp(done ? "late" : "no-read");

    show(address, read);
    done = true;
    outcome("shown");
    clearTimeout(deadline);
    window.__noteReader = { slug: address.slug, path: address.path, workspaceId: workspace.workspaceId, read: read, grant: grant };
    window.dispatchEvent(new Event("note-reader:ready"));
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, SHOWN_MAX_MS);
  }

  // The reason is dropped: an error here can carry an address or a token.
  run().catch(function () { giveUp("failed"); });
})();
