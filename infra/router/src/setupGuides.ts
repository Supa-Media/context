/**
 * The words of the two setup guides, as markdown: `/grokbot.md` and
 * `/claude.md` as they are, and `/grokbot` and `/claude` rendered from them.
 */

import { MCP_ENDPOINT } from "./agentFront";
import { GUIDE_ORIGIN } from "./agentPrimer";

const GROK_TITLE = "Set up Context in Grok Bot";
const CLAUDE_TITLE = "Set up Context in Claude";

/**
 * Grok Bot. The connector steps are Grok Bot's own account controls: one
 * connector, more than one signed-in account, each with a label. The token
 * and sign-out lines are what Context does on that second approval.
 */
export const GROK_MARKDOWN = `# ${GROK_TITLE}

Context is shared Markdown notes. One account can hold several workspaces. An agent connects over MCP and signs in with OAuth. There is no API key to paste.

## 1. Connect

1. In Grok Bot, add a custom connector (a custom MCP server).
2. Name it Context. Choose a remote HTTPS server, not a command that runs on the computer.
3. Server URL: \`${MCP_ENDPOINT}\`
4. Leave the client id, client secret, and headers empty. Context registers the client during sign-in.
5. Add it. When the browser opens, sign in to Context and approve.

The server is MCP over streamable HTTP. A call sends \`Authorization: Bearer\` and the access token. Paste the URL above. Do not invent a different path.

## 2. Workspaces

A workspace is one tree of notes, addressed as \`@name\`.

- The name is 2 to 32 characters: lowercase letters, digits, and hyphens. It cannot start or end with a hyphen. Claiming it is permanent.
- After you can sign in, you claim a handle. That handle is your personal workspace. It stays yours.
- Keep separate areas in separate workspaces: the personal one, one shared workspace per project, a business, a family.
- You can own at most 10. A workspace someone invited you into does not count.
- Create a shared one while signed in, at [context.lc/workspace/new](${GUIDE_ORIGIN}/workspace/new). Or ask the connected agent to create it. Check the handle is free before claiming it.
- One connection reaches every workspace you belong to. Say \`context: "@name"\` when the agent should work in that one.
- \`https://mcp.context.lc/@name/mcp\` only chooses which workspace that connection opens in. It is not another account, and it does not hide the others.

## 3. Share with someone you trust

Context does not charge for an account.

1. Each person signs up at [context.lc](${GUIDE_ORIGIN}) with an email or a phone number, and gets a sign-in code.
2. Make a shared workspace for the notes you both should see. The personal workspace stays with its owner.
3. The owner invites the other person by email or \`@handle\`, as an editor or a member. Only an owner can invite. An owner cannot be created by an invitation.

Roles:

- **Owner.** Invites people, changes notes, and can let an AI read notes marked private.
- **Editor.** Changes team notes. Cannot invite. Cannot see private notes.
- **Member.** Reads team notes. Cannot change them.

Private notes stay with the owners. Team notes are what members can open. No setting publishes a workspace to the internet.

## 4. Two people on one Grok Bot

Each person still needs their own Context account. Grok Bot holds more than one account on the same connector, and each account has a label. The connector can add, rename, and remove those accounts.

1. Add the Context connector once, at \`${MCP_ENDPOINT}\`.
2. Person A signs in.
3. Person A signs out of context.lc in the browser. The approval page is whoever is signed in there. Sign out from the account menu, or the second approval is still person A.
4. Add a second account on the same connector, and person B signs in.
5. Label each account with the person's name.
6. Tell the bot which label to use for whom.

A second sign-in mints a new access token and a new refresh token. The two grants do not replace each other. Calls are authorized by that bearer token. The MCP server does not use a cookie to decide who is calling.

One URL is enough. A different URL does not create a separate account. \`https://mcp.context.lc/@name/mcp\` only chooses which workspace that connection opens in.

## 5. Separate workspaces for separate projects

Use one shared workspace per project. Invite only the people who should see it. The same connector can open any workspace that account belongs to. You do not add the server again for each project.
`;

/**
 * Claude and Claude Code. Connector clicks follow Anthropic's custom-connector
 * help (Free through Enterprise; Free is one connector). Claude Code's command
 * and scopes follow Claude Code's MCP docs: HTTP transport, OAuth per URL.
 */
export const CLAUDE_MARKDOWN = `# ${CLAUDE_TITLE}

The MCP address is \`${MCP_ENDPOINT}\`. The transport is streamable HTTP. Sign-in is OAuth. Do not paste an API key, a client id, or a client secret.

## 1. claude.ai

Custom connectors are on Free, Pro, Max, Ultra, Team, and Enterprise. Free can add one. Claude calls the server from Anthropic's network, so the address has to be public HTTPS on port 443.

On an individual plan, open [Customize, then Connectors](https://claude.ai/customize/connectors). On Pro and Max the help article's path is **+ Add**, then **Add custom connector**. Free and Ultra are on that plans list. The article spells those clicks out for Pro and Max.

1. Name it Context.
2. Server URL: \`${MCP_ENDPOINT}\`
3. Sign-in method: **OAuth**. Some Claude dialogs call it **Sign in now**. Do not choose "No sign-in".
4. OAuth client: **Automatic registration (DCR)**. Some Claude dialogs call it **Register automatically**. Context refuses a client id it has not registered, and it has none to paste.
5. Leave request headers empty. A fixed bearer token is not how this server signs in.
6. Add it, then sign in to Context and approve. You choose whether it can see notes marked private.

On Team and Enterprise, an Owner or Primary Owner adds it first: Organization settings, then Connectors, Add, Custom, Web, with the same URL, OAuth and Automatic registration (DCR). Each member then opens Customize, then Connectors, and presses Connect, signing in with their own Context account. A shared API key is the wrong choice here. Context does not have one.

Turn the connector on for a chat from the + menu, then Connectors.

The clicks are [Anthropic's custom connector guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

## 2. Claude Code

In a terminal:

\`\`\`
claude mcp add --transport http context ${MCP_ENDPOINT}
\`\`\`

Then, in Claude Code, run \`/mcp\` and sign in. You can also run \`claude mcp login context\`. The browser opens, you approve, and Claude Code stores the token. Do not pass \`--header\`. A bearer header skips OAuth.

Where the command saves it:

- \`--scope local\` is the default. This project, this user, in \`~/.claude.json\`.
- \`--scope user\` uses it in every project on this computer, still only for this user.
- \`--scope project\` writes \`.mcp.json\` in the repo. That shares the server address with the team. It does not share the sign-in. Each person runs \`/mcp\` and signs in as themselves.

Adding the same name again at the same scope is refused. Claude Code stores the OAuth sign-in per server URL.

Docs: [Connect Claude Code to tools via MCP](https://code.claude.com/docs/en/mcp).

## 3. Workspaces

A workspace is one tree of notes, addressed as \`@name\` (2 to 32 lowercase letters, digits, and hyphens, permanent once claimed).

- Your handle is your personal workspace. It stays yours.
- Use a separate shared workspace per project, business, or family. You can own at most 10.
- Create one while signed in at [context.lc/workspace/new](${GUIDE_ORIGIN}/workspace/new), or ask Claude to create it.
- One connection reaches every workspace you belong to. Say \`context: "@name"\` to work in that one.
- A URL with \`@name\` in it only picks the workspace the connection opens in. It is not a second account.

## 4. Share with someone you trust

Context does not charge. Anyone can sign up at [context.lc](${GUIDE_ORIGIN}) with an email or a phone number.

The owner of a shared workspace invites the other person by email or \`@handle\`, as an editor or a member.

- **Owner.** Invites, changes notes, and can let an AI read notes marked private.
- **Editor.** Changes team notes. Cannot invite or see private notes.
- **Member.** Reads team notes. Cannot change them.

Invite people into a shared workspace. The personal one stays with its owner.

## 5. Separate projects

One shared workspace per project. Invite only the people who should see it. Do not add the MCP server again for each project.

## 6. Several people

On a Claude Team or Enterprise plan, an Owner or Primary Owner adds the Context connector once. Each member connects it and signs in with their own Context account. Each person's private notes stay private. A workspace is shared only when its owner invites the other person.

One Claude login does not hold two Context accounts.

Claude Code stores one sign-in per server URL. Adding \`${MCP_ENDPOINT}\` twice under two names does not make two Context accounts. \`--scope project\` writes \`.mcp.json\`, so the team shares the address. Each person still runs \`/mcp\` and signs in as themselves. The approval page is whoever is signed in at context.lc, so sign out before the next person approves.
`;
