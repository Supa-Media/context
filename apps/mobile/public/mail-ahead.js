/*
  Agent Mail's first answers, asked for while the app is still starting.

  Starting the app, then waiting for its access token, then for the lists, one after another, took four to six seconds.
  The router adds `<div id="mail-ahead" hidden>`, `note-reader.js` (for its sign-in, `window.__readerSession`) and this
  script to the shell at Agent Mail's address (`infra/router/src/mailAhead.ts`). With a signed-in session on this
  device it gets the workspace's token and asks for the two lists the page opens on, exactly as the page does, and
  leaves the answers on `window.__mailAhead` as promises: the app takes them in place of asking
  (`features/console/mailPage/mailAhead.ts`), arrived or still on their way.

  It draws nothing. Whatever fails here answers null, and the app asks for itself as it always has. The token and the
  answers are in memory only: never stored, never logged.

  Plain, dependency-free and not built. `infra/router/src/mailAheadScript.test.ts` runs it.
*/
/* global window, document, URL */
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

  var signedIn = session.signedIn(convexUrl).catch(none);
  var workspaceId = signedIn
    .then(function (jwt) {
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
  window.__mailAhead = {
    startedAt: Date.now(),
    instanceId: instanceId,
    signedIn: signedIn,
    workspaceId: workspaceId,
    grant: grant,
    inbox: ask({ ask: "chats", view: "inbox" }),
    asks: ask({ ask: "asks" }),
  };
})();
