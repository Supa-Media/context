/**
 * Routing helpers the entry's `route` uses: matching well-known discovery
 * paths, and attaching the link-call hooks to a request's
 * context. Moved verbatim out of `src/index.js`; `route` itself stays there,
 * where its order of checks can be read top to bottom.
 */

import { MACHINE_DOOR, machineDoorFor } from "../machines/texTools.js";
import { renderAppFor } from "./renderApp.js";
import { objectFirstChildren, objectFirstManifest } from "../store/objectManifest.js";
import { PROPS_REQUEST_PATHS } from "../tree/facts.js";
import { attachHomeRoutineReports } from "../notes/chatHomeSeal.js";
import { deliverMail } from "../mail/deliver.js";
import { runLabModel } from "../tools/runModel.js";
import { createTexDevForward } from "./texDevForward.js";
import { editsPinnedContext } from "../context/identity.js";

/**
 * The three link calls, attached to the store for each request.
 *
 * They need the session's access token and the workspace it resolved to, and a
 * tool handler is given a store rather than a session: what a handler may do
 * is decided where the session is, not by a handler reaching for one.
 *
 * Every session has a control plane (`src/index.js` refuses a deployment without
 * one), so these are always attached.
 */
/** Control-plane props asks in flight at once for one larger ask the object did not serve (`tree/facts.js`). */
const CONTROL_PLANE_PROPS_CONCURRENCY = 4;

export function attachLinkCalls(store, session, controlPlane, env) {
  Object.defineProperty(store, "links", {
    value: {
      create: (request) =>
        controlPlane.createLink(session.accessToken, session.workspaceId, request),
      list: () => controlPlane.listLinks(session.accessToken, session.workspaceId),
      revoke: (shareId) =>
        controlPlane.revokeLink(session.accessToken, session.workspaceId, shareId),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // A vault link (`tools/vault.js`): a page where the person saves or shares
  // a login themselves, signed in. The control plane builds the URL.
  // `chatCannot`: the control plane refuses every link this row asks for (`gatewayEditorClearance`), so none is tried.
  const linkRow = (Array.isArray(session.workspaces) ? session.workspaces : []).find((row) => row?.workspaceId === session.workspaceId);
  Object.defineProperty(store, "vaultLinks", {
    value: {
      chatCannot: linkRow?.homeOnly === true || linkRow?.askerOwn === true,
      request: (request) => controlPlane.vaultRequest(session.accessToken, session.workspaceId, request),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // Tex's saved Browserbase profile (`agent/browserProfile.js`), filed under
  // this session's workspace; the control plane makes and releases it.
  Object.defineProperty(store, "browserProfiles", {
    value: {
      get: (owner, chat, provider = null) => controlPlane.browserProfile(session.accessToken, session.workspaceId, { owner, chat, provider }),
      forget: (owner) => controlPlane.browserProfile(session.accessToken, session.workspaceId, { owner, forget: true }),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // Note mail mailboxes (`tools/notes/mail.js`): joined against this context,
  // read back only by the grant that joined.
  // A mailbox joined from a background job's turn carries the job's id, and a
  // line sent on the note is handed to those jobs at once (`mail/deliver.js`).
  const jobMailboxes = (path) => controlPlane.jobMailboxes(session.accessToken, session.workspaceId, path);
  Object.defineProperty(store, "mail", {
    value: {
      workspaceId: session.workspaceId,
      join: (path, name, jobId, machineId) => controlPlane.joinMailbox(session.accessToken, session.workspaceId, path, name, jobId, machineId),
      get: (mailboxId) => controlPlane.getMailbox(session.accessToken, mailboxId),
      leave: (path, name) => controlPlane.leaveMailbox(session.accessToken, session.workspaceId, path, name),
      // A bot bound at its new card takes over its earlier card's joins under its mail name (`tools/notes/botBind.js`).
      handOver: (name, fromGrants) => controlPlane.handOverBotJoins(session.accessToken, session.workspaceId, name, fromGrants),
      read: (mailboxId, readThrough) => controlPlane.markMailRead(session.accessToken, mailboxId, readThrough),
      deliver: (line) =>
        deliverMail(env, {
          jobMailboxes,
          askTex: (path, mailboxId, line) => controlPlane.askTexMail(session.accessToken, session.workspaceId, path, mailboxId, line),
          askChat: (path, mailboxId) => controlPlane.askChatMail(session.accessToken, session.workspaceId, path, mailboxId),
        }, line),
      // The person's own Tex as the seat for an agent of theirs that holds none (`docs/decisions/note-mail.md`).
      texSeat: (path) => controlPlane.texSeatMailbox(session.accessToken, session.workspaceId, path),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // An email the person said yes to (`tools/email.js`), sent through their
  // own Gmail. The control plane picks the sender off this token and holds the limits.
  Object.defineProperty(store, "email", {
    value: {
      check: (email) => controlPlane.sendPersonEmail(session.accessToken, session.workspaceId, email, { check: true }),
      send: (email) => controlPlane.sendPersonEmail(session.accessToken, session.workspaceId, email),
      // A draft saved in their Gmail for them to send; it reaches nobody.
      draft: (email) => controlPlane.savePersonEmailDraft(session.accessToken, session.workspaceId, email),
      // Their mail read live from Gmail (`tools/emailRead.js`), for what the notes do not hold.
      search: (search) => controlPlane.personMailSearch(session.accessToken, session.workspaceId, search),
      read: (address, id, options) => controlPlane.personMailRead(session.accessToken, session.workspaceId, address, id, options),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // A calendar change the person said yes to (`tools/calendarWrite.js`), and reading it live.
  Object.defineProperty(store, "calendar", {
    value: {
      check: (change) => controlPlane.changePersonCalendar(session.accessToken, session.workspaceId, change, { check: true }),
      change: (change) => controlPlane.changePersonCalendar(session.accessToken, session.workspaceId, change),
      // Days of their calendars read live from Google (`tools/calendarRead.js`).
      days: (request) => controlPlane.personCalendarDays(session.accessToken, session.workspaceId, request),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // A Google Chat message the person said yes to (`tools/googleChat.js`), and their spaces, by name.
  Object.defineProperty(store, "googleChat", {
    value: {
      check: (message) => controlPlane.sendGoogleChat(session.accessToken, session.workspaceId, message, { check: true }),
      send: (message) => controlPlane.sendGoogleChat(session.accessToken, session.workspaceId, message),
      spaces: (request) => controlPlane.googleChatSpaces(session.accessToken, session.workspaceId, request),
      // What was written to them lately, for a check-in (`agent/checkInSources.js`).
      recent: (request) => controlPlane.googleChatRecent(session.accessToken, session.workspaceId, request),
      // One conversation the person named, read live (`tools/googleChatRead.js`).
      conversation: (request) => controlPlane.googleChatConversation(session.accessToken, session.workspaceId, request),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // Setting a workspace up (`tools/workspaces.js`): created as this person,
  // laid out, connected or invited into in this context. The control plane clears each.
  Object.defineProperty(store, "workspaceSetup", {
    value: {
      create: (request) => controlPlane.createWorkspace(session.accessToken, session.workspaceId, request),
      layout: (request) => controlPlane.layoutWorkspace(session.accessToken, session.workspaceId, request),
      connectGoogle: (kind) => controlPlane.connectGoogle(session.accessToken, session.workspaceId, kind),
      invite: (invitations) => controlPlane.inviteToWorkspace(session.accessToken, session.workspaceId, invitations),
      // Who is in it, a member's role, removing one, taking an invitation back (`tools/members.js`), by its owner.
      members: (request) => controlPlane.workspaceMembers(session.accessToken, session.workspaceId, request),
      // The person's own invitations, and their answer to one (`tools/workspaces.js` `toolJoinWorkspace`).
      invitations: (request) => controlPlane.workspaceInvitations(session.accessToken, session.workspaceId, request),
      // The person's own username, previewed or changed from their own chat with Tex (`tools/username.js`).
      username: (request) => controlPlane.accountUsername(session.accessToken, request),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // Connected apps (`tools/connectors.js`): a link to connect one, and one call
  // through it. The control plane clears each and holds the app's token.
  Object.defineProperty(store, "connectors", {
    value: {
      request: (provider) => controlPlane.connectRequest(session.accessToken, session.workspaceId, provider),
      call: (request) => controlPlane.connectCall(session.accessToken, session.workspaceId, request),
      apps: () => controlPlane.connectApps(session.accessToken, session.workspaceId),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // A bot's webhook (`tools/notes/botSettings.js`): saved sealed, tested or listed by the control plane, cleared as this person.
  Object.defineProperty(store, "botHooks", {
    value: (request) => controlPlane.botHook(session.accessToken, session.workspaceId, request),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // A bot's helpers (`tools/notes/botHelpers.js`): started with this connection's own token, ended with it too.
  Object.defineProperty(store, "botHelpers", {
    value: {
      start: (fields) => controlPlane.botHelper("start", { ...fields, accessToken: session.accessToken, expectedWorkspaceId: session.workspaceId }),
      end: (helperId) => controlPlane.botHelper("end", { helperId, accessToken: session.accessToken }),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // A website's status, check or publish (`write_note` `site`), for this context.
  Object.defineProperty(store, "site", {
    value: (request) => controlPlane.site(session.accessToken, session.workspaceId, request),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // Forms cut B2: an owner's or editor's agent may turn the website on for one form (`tools/notes/site.js`
  // `site: { action: "on" }`). Behind `CONTEXT_FORMS_SITE_SWITCH = "on"`: off unless set.
  if (env?.CONTEXT_FORMS_SITE_SWITCH === "on") {
    Object.defineProperty(store, "siteSwitch", { value: true, enumerable: false, writable: false, configurable: true });
  }
  // A picture of one page of the app as this connection's person sees it (`renderApp.js`, `tools/renderPage.js`).
  Object.defineProperty(store, "renderApp", {
    value: renderAppFor({ session, controlPlane, env }),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // The browser that photographs a published page (`infra/site-shots`), when
  // this deployment binds one. It is only ever handed the address the control
  // plane built for this context, after it cleared the caller.
  if (typeof env?.SITE_SHOTS?.fetch === "function") {
    Object.defineProperty(store, "shootSite", {
      value: async (request) => {
        const response = await env.SITE_SHOTS.fetch("https://site-shots/shoot", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok || !body || !Array.isArray(body.shots)) {
          return { error: typeof body?.error === "string" ? body.error : `the browser answered ${response.status}` };
        }
        return body;
      },
      enumerable: false,
      writable: false,
      configurable: true,
    });
  }
  // The workspace owner's zone, which a note's date properties are written in (`notes/dateStamp.js`). The binding this
  // store was opened from carries it (`sessionStore.js` `boundOwnerTimeZone`), kept in the object's sealed copy and
  // cleared there when the zone changes, so a save asks `/gateway/time-zone` only where the binding did not say.
  Object.defineProperty(store, "ownerTimeZone", {
    value: async () => {
      const bound = store.boundOwnerTimeZone;
      if (bound === null || typeof bound === "string") return bound;
      return await controlPlane.ownerTimeZone(session.accessToken, session.workspaceId);
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // The same zone, kept on the workspace's object after the control plane answers it (`dateFacts.js` `rememberZone`),
  // so the next save does not ask again.
  Object.defineProperty(store, "rememberTimeZone", {
    value: (zone) => (typeof store.objectFacts === "function" ? store.objectFacts({ ask: "rememberZone", zone }) : null),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // `report_problem`: filed as this connection's person, resolved from its own
  // token by the control plane. Not tied to a workspace, so the same call on
  // every store a request touches. `texts` only from `tools/reportGate.js`.
  Object.defineProperty(store, "reportProblem", {
    value: (message, texts) => controlPlane.reportProblem(session.accessToken, message, texts),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // `pair_device`: this connection's session approves the code its own computer's runner shows. The control plane
  // approves it as this token's person, into this workspace, and always as a mail-only device tied to this grant.
  Object.defineProperty(store, "pairDevice", {
    value: (code) => controlPlane.texMachinePairApproveFromGrant(session.accessToken, session.workspaceId, code),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // `tex_line`: the person's own 1:1 between production and staging Tex. Tex's Worker asks the control plane whose
  // number this grant is and moves that chat alone (`tools/texLine.js`); nothing here names a chat.
  Object.defineProperty(store, "texLine", {
    value: async (call) => {
      const worker = env?.TEXTING;
      if (typeof worker?.lineSelf !== "function") return null;
      return await worker.lineSelf({ grantToken: session.accessToken, ...call });
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // Tex's machine tools (`machines/texTools.js`): its reads and changes of the person's computers, bound here so the
  // tool layer is handed functions, never the env.
  Object.defineProperty(store, MACHINE_DOOR, {
    value: machineDoorFor(env, controlPlane),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // `dream_now`: Tex's dream for this context, now. The control plane clears
  // the owner of their personal workspace off this token and decides.
  Object.defineProperty(store, "dreamNow", {
    value: () => controlPlane.dreamNow(session.accessToken, session.workspaceId),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // `run_model`: a Workers AI model run for the Architecture Lab with this deployment's own binding. Staff only:
  // `runLabModel` decides from this connection's session (`tools/runModel.js`).
  Object.defineProperty(store, "runLabModel", {
    value: (args) => runLabModel({ ai: env?.AI, session, workspace: session.workspaceId, args }),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // `tex_dev`: developing on Tex. Given only to a connection whose person edits @context-lc's AI setup, and forwarded
  // to Tex's Worker, which asks the control plane again on every call (`texDevForward.js`).
  if (editsPinnedContext(session)) {
    const texDev = createTexDevForward({ env, session });
    Object.defineProperty(store, "texDev", { value: texDev, enumerable: false, writable: false, configurable: true });
  }
  // `answer_report`: staff reply to one report; the control plane decides who is staff and whose report it is.
  Object.defineProperty(store, "answerReport", {
    value: (reference, message, { text = true } = {}) =>
      text ? controlPlane.answerReport(session.accessToken, reference, message) : controlPlane.closeReport(session.accessToken, reference),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // `feature_flags`: staff read or set one of Context's flags; the control plane decides on this connection's own token.
  Object.defineProperty(store, "featureFlags", {
    value: (set) => controlPlane.featureFlags(session.accessToken, set),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // `notify_me`: a ping for this connection's person. The control plane
  // clears the owner of their personal workspace off this token and decides.
  Object.defineProperty(store, "requestAttention", {
    value: (urgency, deliver) => controlPlane.requestAttention(session.accessToken, session.workspaceId, urgency, deliver),
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // Whether this person's own mailboxes are working (`agent/mailHealth.js`):
  // the owner of their personal workspace only, decided by the control plane.
  Object.defineProperty(store, "mailHealth", {
    value: {
      read: () => controlPlane.readMailHealth(session.accessToken, session.workspaceId),
      raise: (mailboxes) => controlPlane.raiseMailNotices(session.accessToken, session.workspaceId, mailboxes),
      // Their own onboarding state (life rung, catalog marks, an AI app connected), the same owner rule, for their Tex's Nudge.
      onboarding: () => controlPlane.readOnboardingState(session.accessToken, session.workspaceId),
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // The tree, for the agent tools that list (`tree/served.js`): the workspace's
  // object where its notes live there (`store/objectManifest.js`), else the
  // control plane, which picks the workspace and clearance off this token's grant.
  const readControlManifest = (page, options) => controlPlane.readTreeManifest(session.accessToken, session.workspaceId, page, options);
  Object.defineProperty(store, "treeManifest", {
    value: store.objectReading ? objectFirstManifest(readControlManifest, store.objectReading) : readControlManifest,
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // The name guards' one-level question (`tree/twins.js`), where the notes live in the workspace's object.
  const treeChildren = store.objectReading ? objectFirstChildren(store.objectReading) : null;
  if (treeChildren !== null) {
    Object.defineProperty(store, "treeChildren", { value: treeChildren, enumerable: false, writable: false, configurable: true });
  }
  // Its facts: a move's link candidates and the chaos score's extras (`tree/facts.js`). Where the notes live in the
  // workspace's object, their links and props are asked there first (`store/objectLookup.js` `objectFirstFacts`).
  Object.defineProperty(store, "treeFacts", {
    value: async (request) => {
      // A writer's names ask goes to the object first too (`objectFirstNames`); the note cap's count stays the control plane's.
      const fromObject =
        request?.ask === "names"
          ? typeof store.objectNames === "function"
            ? await store.objectNames(request)
            : null
          : typeof store.objectFacts === "function"
            ? await store.objectFacts(request)
            : null;
      if (fromObject !== null) return fromObject;
      // The object names up to `OBJECT_PROPS_REQUEST_PATHS` notes an ask; the control plane a hundred, so a larger
      // props ask it did not serve goes there a hundred at a time, as it did before (`tree/facts.js`).
      if (request?.ask === "props" && Array.isArray(request.paths) && request.paths.length > PROPS_REQUEST_PATHS) {
        const parts = [];
        for (let at = 0; at < request.paths.length; at += PROPS_REQUEST_PATHS) parts.push(request.paths.slice(at, at + PROPS_REQUEST_PATHS));
        const props = [];
        for (let at = 0; at < parts.length; at += CONTROL_PLANE_PROPS_CONCURRENCY) {
          const answers = await Promise.all(parts.slice(at, at + CONTROL_PLANE_PROPS_CONCURRENCY).map((paths) => controlPlane.readTreeFacts(session.accessToken, session.workspaceId, { ...request, paths })));
          for (const answer of answers) {
            if (answer?.served !== true || !Array.isArray(answer.props)) return answer;
            props.push(...answer.props);
          }
        }
        return { served: true, props };
      }
      return await controlPlane.readTreeFacts(session.accessToken, session.workspaceId, request);
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
  // A chat home's door: a routine written there is reported, and only one inside the home (`notes/chatHomeSeal.js`).
  attachHomeRoutineReports(store, session, controlPlane);
}

/* ----------------------------- auth & scoping ----------------------------- */

/**
 * Match the two discovery documents, with or without a resource path suffix.
 *
 * RFC 9728 §3 inserts the well-known segment between the host and the resource
 * path, so a resource at `/@seyi/mcp` publishes metadata at
 * `/.well-known/oauth-protected-resource/@seyi/mcp`. Clients probe the
 * path-suffixed form first and the bare form second, so both are served — and
 * the suffix is read for a slug rather than ignored.
 */
export function matchWellKnown(path) {
  const protectedResource = path.match(/^\/\.well-known\/oauth-protected-resource(\/.*)?$/);
  if (protectedResource) {
    // The suffix is the resource *path*, so it ends in "/mcp" — which is itself
    // a valid-looking slug. Trimming that first is what stops
    // `/.well-known/oauth-protected-resource/mcp` — the exact URL this worker's
    // own 401 challenge points at — from being read as a workspace called "mcp"
    // and answering with metadata for a resource nobody asked about.
    const suffix = (protectedResource[1] || "").replace(/\/mcp\/?$/, "");
    const named = suffix.match(/^\/@?([a-z0-9-]{2,32})$/);
    return { kind: "protected-resource", slug: named ? named[1] : null };
  }
  if (/^\/\.well-known\/oauth-authorization-server(\/.*)?$/.test(path)) {
    return { kind: "authorization-server", slug: null };
  }
  return null;
}
