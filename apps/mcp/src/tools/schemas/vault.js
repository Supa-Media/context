/** The vault tools' definitions: logins and secrets an agent may name and ask about, never read. */

export function vaultToolDefinitions() {
  return [
    {
      name: "vault_list",
      title: "List saved logins and secrets",
      description:
        "The logins and secrets (API keys, environment variables, custom fields) in this workspace's vault that this person may use: " +
        "each one's id, name, the sites it fills on, and its field names with which of dev, staging and prod hold a value. " +
        "You never see a username, password or value, and nobody can give you one; Tex's browser fills them in itself, and the person sees values on the page vault_view_link gives them. " +
        "A personal workspace's vault is the person's own; a shared workspace's holds logins people chose to share there. " +
        "Pass fetch to call an API with a saved key without seeing it: Context adds the key to your request, only for the one site the entry lists as usable through fetch, and hides the key if the answer repeats it.",
      inputSchema: {
        type: "object",
        properties: {
          fetch: {
            type: "object",
            description: "Make one https request through Context with one field of an entry added. Instead of listing.",
            properties: {
              entry: { type: "string", description: "The entry's id, from vault_list." },
              field: { type: "string", description: "The field to add, e.g. API_KEY." },
              env: { type: "string", enum: ["dev", "staging", "prod"], description: "Which environment's value, for a per-environment field." },
              url: { type: "string", description: "The full https address, on the entry's site, e.g. https://api.example.com/v1/items?limit=3." },
              method: { type: "string", enum: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"], description: "Default GET." },
              headers: {
                type: "array",
                maxItems: 40,
                description: "Extra headers, e.g. [{ name: \"Content-Type\", value: \"application/json\" }]. The key's own header is added by Context.",
                items: {
                  type: "object",
                  properties: { name: { type: "string" }, value: { type: "string" } },
                  required: ["name", "value"],
                  additionalProperties: false,
                },
              },
              body: { type: "string", description: "The request body as text, e.g. JSON or form fields." },
            },
            required: ["entry", "field", "url"],
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    {
      name: "vault_add_link",
      title: "Link to save a login, secret or card",
      description:
        "Get a private link where the person saves a login, a secret such as API keys and environment variables, or a payment card, themselves, signed in to Context. " +
        "Use it whenever one is needed and is not in vault_list, and whenever someone tries to send you a password, key, token or card number: never take one in a message. " +
        "For a secret, name the fields you expect (e.g. OPENAI_API_KEY); they are per environment (dev, staging, prod) unless perEnv is false. " +
        "Text the link in one short line with what you'll do once it's saved, nothing more: the page itself says it is private, who can use it and how long it lasts, and you carry on by yourself once it is saved. " +
        "In a group chat it saves to the chat's workspace and the page offers that chat first; never ask which vault unless the chat reaches several workspaces and their words don't say which.",
      inputSchema: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["login", "secret", "card"], description: "login (username and password), secret (named fields) or card (a payment card). Default login." },
          name: { type: "string", description: "What to call it, e.g. Netflix or OpenAI. Optional; they can change it." },
          site: { type: "string", description: "The site it fills on, e.g. netflix.com: the domain they sign in on, which a login fills only on. Never guess it from the name, even one you think you know: unless they texted the address, search_web for the company and what it's for first (theCut the barber app is thecut.co; thecut.com is a magazine) and use the domain of the result that is that company; ask them only when two sites still fit. Needed for a login. Optional for a secret or a card (a card with none fills at any checkout, each time on their yes); they can change it." },
          fields: {
            type: "array",
            items: { type: "string" },
            maxItems: 30,
            description: "Field names to start the form with, e.g. [\"OPENAI_API_KEY\", \"OPENAI_ORG_ID\"]. Optional; they can add and remove fields.",
          },
          perEnv: { type: "boolean", description: "Whether those fields hold one value each for dev, staging and prod. Default true for a secret." },
        },
        additionalProperties: false,
      },
      // The site argument tells the model to search the public web for the company domain, and the tool returns a URL the person opens.
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    {
      name: "vault_share_link",
      title: "Link to share a login",
      description:
        "Get a link where the person confirms giving one saved login to another member of this shared workspace. " +
        "You cannot share a login yourself: only the person, signed in, can press Share on that page. " +
        "After they do, that member and their own assistants can have it filled in for them. " +
        "Personal logins stay personal: to share one, the person saves it in the shared workspace first (vault_add_link with context set to it).",
      inputSchema: {
        type: "object",
        properties: {
          entry: { type: "string", description: "The login's id, from vault_list." },
          with: { type: "string", description: "Who to share it with: their @handle." },
        },
        required: ["entry", "with"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "vault_view_link",
      title: "Link to see a saved secret",
      description:
        "Get a private link where the person sees one saved entry's values, signed in to Context: reveal or copy each one, or copy a whole environment as a .env file. " +
        "Use it when they ask for a key, a password or their env variables. You never see the values; only they do, on that page.",
      inputSchema: {
        type: "object",
        properties: {
          entry: { type: "string", description: "The entry's id, from vault_list." },
          env: { type: "string", enum: ["dev", "staging", "prod"], description: "Open the page on this environment. Optional." },
        },
        required: ["entry"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
