# The texting assistant

Tex, the assistant people text, is a separate service in its own private repository. It reaches Context only through Context's door (`texMcpDoor` and the `tex_*` actions) and the `@supa-media/tex-contract` package, and it is an MCP client of Context like any other. Context keeps the parts of Tex that the non-negotiables place here: a person's Tex notes, the vault, group chat homes, and identity and grants in the control plane.

- [tex-service](./texting-assistant/tex-service.md): Tex is its own service; the door's rules, the contract and the deploy wait.
- [tex-dev-tool](./texting-assistant/tex-dev-tool.md): `tex_dev` is staff-only, forwarded to Tex's Worker, and every change is a revision that can be undone.
- [captured-prompts](./texting-assistant/captured-prompts.md): the prompt words kept to debug a developer's turn show only in their `tex_dev` read, for 30 days, and are left out of every other read.
- [capabilities](./texting-assistant/capabilities.md): one list of what Tex can do, held in the contract and checked by Context's CI.
- [tex-durable-objects](./texting-assistant/tex-durable-objects.md): Tex's notes live in Durable Objects, one per personal workspace and one per group chat.
- [chat-homes](./texting-assistant/chat-homes.md): a group chat's home is sealed in `@context-lc`, and only the chat's people open it.
- [invited-family](./texting-assistant/invited-family.md): an invited phone number counts as a member of a workspace for a chat.
- [own-chat-line](./texting-assistant/own-chat-line.md): a group's guest may be told once that they can text Tex on their own; off until launch.
- [vault](./texting-assistant/vault.md): an AI uses a login, key or card without seeing it, and only Context seals and opens it.
- [gateway-keys](./texting-assistant/gateway-keys.md): Tex's Worker may hold the model keys as Worker secrets, the one exception to non-negotiable 1; the gateway holds the bots' GitHub App key (2026-12-12).
- [setup-by-text](./texting-assistant/setup-by-text.md): Tex asks the name first and suggests a handle; over SMS a pick waits on a code texted to the number.
- [sign-in-codes-from-tex](./texting-assistant/sign-in-codes-from-tex.md): a phone that texts Tex gets its sign-in code in that thread; a link Tex texts opens sign-in and never signs in by itself.
