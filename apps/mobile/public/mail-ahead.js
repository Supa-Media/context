/*
  Agent Mail's first answers, asked for while the app is still starting.

  Starting the app, then waiting for its access token, then for the lists, one after another, took four to six seconds.
  The router adds `<div id="mail-ahead" hidden>`, `note-reader.js` (for its sign-in, `window.__readerSession`) and this
  script to the shell at Agent Mail's address (`infra/router/src/mailAhead.ts`). With a signed-in session on this
  device it gets the workspace's token and asks for the two lists the page opens on and what the top chats open
  on, exactly as the page does, and leaves the answers on `window.__mailAhead` as promises: the app takes them in place of asking
  (`features/console/mail/page/mailAhead.ts`), arrived or still on their way.

  It draws nothing. Whatever fails here answers null, and the app asks for itself as it always has. The token and the
  answers are in memory only: never stored, never logged.

  Plain, dependency-free and not built. `infra/router/src/mailAhead.test.ts` runs it.
*/
/* global window, document, localStorage, URL */
(function () {
  "use strict";

  var el = document.getElementById("mail-ahead");
  var session = window.__readerSession;
  if (!el || !session) return;
  var convexUrl = el.getAttribute("data-convex-url");
  var slug = el.getAttribute("data-slug");
  var gateway;
  try {
    gateway = new URL(el.getAttribute("data-mcp-endpoint") || "");
  } catch (e) {
    return;
  }
  if (!convexUrl || !slug || (gateway.protocol !== "https:" && gateway.protocol !== "http:")) return;

  /** This page's console, in letters, digits and dashes: the app goes on as the same one, so it cancels no token of its own. */
  var instanceId = "ahead-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  function none() {
    return null;
  }

  /**
   * The id of the workspace with this name, from the copy the app keeps on this device until sign-out
   * (`features/offline/cache.ts`), or null: it saves asking for the list. Only a guess, and it opens nothing: the server
   * decides whose token it gives, and the app takes the answers only when the id is the workspace it opened.
   */
  function heldId() {
    var start = "context.lc.offline\u001fv2\u001fcontext\u001f";
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (!key || key.indexOf(start) !== 0) continue;
        var kept = JSON.parse(localStorage.getItem(key) || "null");
        var each = kept && kept.value;
        if (each && each.slug === slug && typeof each.workspaceId === "string") return each.workspaceId;
      }
    } catch (e) {
      /* The list is asked for instead. */
    }
    return null;
  }

  var held = heldId();
  var signedIn = session.signedIn(convexUrl).catch(none);
  var workspaceId = signedIn
    .then(function (jwt) {
      if (jwt && held) return [{ slug: slug, workspaceId: held }];
      return jwt ? session.convex(convexUrl, "query", "functions/workspaces:listMyWorkspaces", {}, jwt) : null;
    })
    .then(function (all) {
      var mine = Array.isArray(all) ? all.filter(function (each) { return each && each.slug === slug && typeof each.workspaceId === "string"; })[0] : null;
      return mine ? mine.workspaceId : null;
    })
    .catch(none);
  var grant = Promise.all([signedIn, workspaceId])
    .then(function (both) {
      if (!both[0] || !both[1]) return null;
      return session.convex(convexUrl, "action", "functions/agentGrant:mintConsoleGrant", { workspaceId: both[1], consoleInstanceId: instanceId }, both[0]);
    })
    .catch(none);
  function ask(body) {
    return grant
      .then(function (held) {
        return held && typeof held.accessToken === "string" && held.accessToken !== "" ? session.post(gateway.origin + "/files/mail", body, held.accessToken) : null;
      })
      .catch(none);
  }
  /** What the top chats open on, in one read, as soon as the list says which they are: a press often comes right behind it. */
  var AHEAD_ROWS = 8;
  function threadsOf(listed) {
    var all = listed && listed.status === 200 && listed.body && Array.isArray(listed.body.chats) ? listed.body.chats : [];
    var chats = all
      .map(function (each) { return each && each.chat; })
      .filter(function (chat, at, every) { return typeof chat === "string" && chat !== "" && every.indexOf(chat) === at; })
      .slice(0, AHEAD_ROWS);
    if (chats.length === 0) return null;
    return ask({ ask: "threads", chats: chats }).then(function (answer) { return { chats: chats, answer: answer }; });
  }
  var inbox = ask({ ask: "chats", view: "inbox" });
  window.__mailAhead = {
    startedAt: Date.now(),
    instanceId: instanceId,
    signedIn: signedIn,
    workspaceId: workspaceId,
    grant: grant,
    inbox: inbox,
    asks: ask({ ask: "asks" }),
    threads: inbox.then(threadsOf).catch(none),
  };
})();
