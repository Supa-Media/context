/**
 * Setting a workspace up: `create_workspace`, `apply_layout`, `connect_google`
 * (decided by Dev2, 2026-10-17: what is UI-only about Context itself is doable
 * through the MCP), and `invite_member` (the owner, 2026-10-20: Tex invites the
 * people a shared workspace is for), and `join_workspace` (t116, 2026-12-01: an agent offers the person
 * the workspace they were invited to, so they join their team's instead of making a second). Reached as `manage` actions (`../v2/actions.js`); listed
 * here for their schemas, which is what those actions are checked against.
 */

/** People to invite, as both `create_workspace` and `invite_member` take them. */
const PEOPLE = {
  type: "array",
  minItems: 1,
  maxItems: 10,
  description: "Who to invite: each an email address or a Context @handle, as an editor (writes notes; the default) or a member (reads).",
  items: {
    type: "object",
    properties: {
      who: { type: "string", description: "An email address, or a Context @handle." },
      role: { type: "string", enum: ["editor", "member"], description: "editor writes notes (the default); member reads." },
    },
    required: ["who"],
    additionalProperties: false,
  },
};

export function workspaceToolDefinitions() {
  return [
    {
      name: "create_workspace",
      title: "Create a workspace",
      description:
        "Create a new shared workspace owned by the person, with them as its only member. slug is its " +
        "@handle (lowercase letters, digits and hyphens; permanent once claimed), name what it is called. " +
        "Pass dry_run: true first to check the handle is free without claiming it. A real create waits for " +
        "the person's yes, because a handle is never freed. Context gives it storage " +
        "it runs where it can; the answer says. Then lay it out with apply_layout, passing context set to " +
        "the new @handle. invite asks the people it is for in at the same time, under the same yes: Context " +
        "emails each an invitation.",
      inputSchema: {
        type: "object",
        properties: {
          slug: { type: "string", description: "The @handle, e.g. acme-studio. Permanent once claimed." },
          name: { type: "string", description: "The name it is shown as, e.g. Acme Studio. Needed unless dry_run." },
          dry_run: { type: "boolean", description: "Only say whether slug is free; claim nothing." },
          invite: PEOPLE,
        },
        required: ["slug"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "apply_layout",
      title: "Lay out a workspace",
      description:
        "Lay down a workspace's starting folders, or add one built-in folder. template para is the five " +
        "standard folders (Inbox, Projects, Areas, Resources, Archive); business adds Clients and Teams; " +
        "product adds Teams and Products. A layout is written once, into a workspace whose storage is " +
        "connected and empty, by its owner. folder adds one built-in folder (clients, teams, products, or " +
        "a standard one it lacks) under its fixed name, for an owner or editor. Pass one of the two.",
      inputSchema: {
        type: "object",
        properties: {
          template: { type: "string", enum: ["para", "business", "product"], description: "The starting layout." },
          folder: {
            type: "string",
            enum: ["clients", "teams", "products", "inbox", "projects", "areas", "resources", "archive"],
            description: "One built-in folder to add.",
          },
          job: {
            type: "string",
            description:
              "A built-in job (inbox, projects, areas, resources, archive, tex, clients, teams, products): with path, " +
              "the folder that does it from now on, wherever it is nested (owner only; nothing moves); with remove, " +
              "take an optional job away; alone, make its folder at the top.",
          },
          path: { type: "string", description: "With job: the folder that does it. Archive stays at the top." },
          remove: { type: "boolean", description: "With job: no folder does this optional job any more." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "manage_members",
      title: "Manage a workspace's members",
      description:
        "A shared workspace's members, for its owner (pass context set to its @handle). op \"list\" says who is in it, " +
        "with each person's role and @handle (emails: true adds their email addresses, only when the owner asks for them), " +
        "and who is invited and not joined yet. op \"set_role\" makes someone an editor or a member (who, role). op " +
        "\"remove\" (who) first answers a line to say back to the owner and a confirm code, and removes nobody; call it " +
        "again with confirm only after the owner confirms in the same chat, and their connected AI clients lose it at " +
        "once. op \"cancel_invite\" takes a pending invitation back (who, as it was sent). who is their @handle or " +
        "email address. Co-owners and handing the workspace over stay in the Context app, because they ask the owner's " +
        "email code. People groups (what a folder or note rule names, like @crew-leads): op \"groups\" lists them and who " +
        "each names; \"make_group\" (group: a label like leads); \"group_add\" and \"group_remove\" (group, who: someone " +
        "already in the workspace; say back who, which group and what they can now open); \"delete_group\" (group) first " +
        "answers a line to say back and a confirm code, like remove. who is exact: if the owner's name for someone fits more " +
        "than one member, ask which one, never guess. Refused from a group chat, and a change is refused on a turn that " +
        "read something untrusted.",
      inputSchema: {
        type: "object",
        properties: {
          op: {
            type: "string",
            enum: ["list", "set_role", "remove", "cancel_invite", "groups", "make_group", "group_add", "group_remove", "delete_group"],
            description: "What to do.",
          },
          group: { type: "string", maxLength: 120, description: "For a group op: the group's name (@crew-leads) or label (leads)." },
          who: { type: "string", maxLength: 320, description: "Their @handle or email address; for cancel_invite, who the invitation went to." },
          role: { type: "string", enum: ["editor", "member"], description: "For set_role: the role they get." },
          emails: { type: "boolean", description: "For list: include email addresses, only when the owner asked for them." },
          confirm: { type: "string", maxLength: 10, description: "For remove or delete_group: the code the first call answered, after the owner confirmed." },
        },
        required: ["op"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    {
      name: "manage_username",
      title: "Change their username",
      description:
        "Change the person's own username, from their own chat with Tex only (never a group chat). new is the name they " +
        "want, without the @. It waits for their yes first: the ask names the old name, the new one and the changes left. " +
        "Twice in a lifetime; the old name stays theirs and keeps working. dry_run: true checks it and changes nothing. " +
        "A taken or reserved name, or a third change, is refused in words.",
      inputSchema: {
        type: "object",
        properties: {
          new: { type: "string", maxLength: 80, description: "The username they want, e.g. ada-l." },
          dry_run: { type: "boolean", description: "Check the name and say what would change, changing nothing." },
        },
        required: ["new"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    {
      name: "invite_member",
      title: "Invite people",
      description:
        "Invite people into a shared workspace the person owns (pass context set to its @handle): Context emails " +
        "each an invitation they accept in the app. It waits for the person's yes, because an email cannot be " +
        "unsent. A personal workspace is never shared this way. The answer is the same whether or not someone " +
        "already has a Context account.",
      inputSchema: {
        type: "object",
        properties: { people: PEOPLE },
        required: ["people"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    {
      name: "join_workspace",
      title: "Join a workspace you were invited to",
      description:
        "The workspaces the person has been invited to and can still answer, by @handle, name and role, and their " +
        "answer to one. With no workspace, lists them; with workspace alone, looks that one up and answers nothing. With workspace and answer join, makes them a member; with " +
        "answer decline, says no, and the invitation is gone. Answer only with the person's own yes or no: " +
        "offer it as \"You've been invited to @handle. Want to join it?\" (with who invited them when the list names them), never who else is in it.",
      inputSchema: {
        type: "object",
        properties: {
          workspace: { type: "string", description: "The @handle of the workspace they were invited to." },
          answer: { type: "string", enum: ["join", "decline"], description: "Their answer, with workspace." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "connect_google",
      title: "Link to connect Google",
      description:
        "Get the link where the person connects Gmail or Google Calendar to their personal workspace " +
        "themselves: they open it, sign in to Context if asked, press Connect Google, and sign in to Google. You cannot " +
        "finish a Google sign-in for them, and the link is the page, not Google's own address. kind ai gives the page where " +
        "they allow AI access to an account already connected, when a Google tool says AI access isn't allowed yet.",
      inputSchema: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["gmail", "calendar", "ai"], description: "What to connect, or ai to allow AI access to a connected account." },
        },
        required: ["kind"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
