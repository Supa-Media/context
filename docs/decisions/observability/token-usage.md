# Token usage at the MCP boundary

Decided by the owner on 2026-10-08.

## What is measured

Only what crosses the Context MCP boundary, in both directions:

- **Tokens into Context:** the tool name and its arguments, as the agent sent them.
- **Tokens out of Context:** the text of each content block, embedded resource
  text, and any `structuredContent`, as the agent reads them. The JSON-RPC
  envelope is excluded: it is a fixed overhead the model mostly never sees.

The model's own reasoning, prompts and provider-reported usage are not measured.
They are the agent's business, and Context cannot see them for external clients
anyway. Images are counted as a separate number rather than tokenized, because
models charge for images by size and base64 through a text tokenizer is noise.

Failed and refused calls are counted, as `mcp.failed_calls`, with their tokens:
a refusal still costs the agent what it reads.

## The count: estimated, with no tokenizer in the gateway

Every count is 4 UTF-8 bytes per token, labelled `estimated` on its row
(2026-12-05, proposed by Workhorse during the gateway memory incident, on
Steve Jobs's word; replaces exact counting from 2026-10-08).

Exact counting used `js-tiktoken` with `o200k_base`. Measured on V8, building
its encoder peaked at about 90 MB of heap and kept about 68 MB for the
isolate's life, in every isolate that served one tool call: more than half of
a Worker's 128 MB, beside the requests it serves. Isolates were dying at the
limit and taking writes in flight with them. The decision of 2026-10-08 had
measured its bundle size and CPU, not its heap.

What a reversal would cost: put exact counting back only outside the gateway's
isolates (a Worker of its own, called behind the response with the counts'
text never stored), and only with a heap budget test beside it.
`apps/mcp/test/tokens.test.mjs` fails if counting keeps more than 2 MB.

Rows written before the change say `exact`; rows after say `estimated`, so the
two never mix silently.

## The breakdown, and why it is allowed

`usageHourly` holds counts by UTC day, UTC hour, workspace, person, agent (the
grant's OAuth client), model, metric and method. This is the one place the
control plane keeps anything finer than a day, which "Usage is counted, never
logged" otherwise rules out. What keeps it a counter rather than a log:

- **Taken from our clock:** the hour comes from the control plane's clock,
  never from a caller.
- **Already ours:** the agent and the person are ids the control plane already
  holds as grants.
- **Closed vocabularies:** the metric and the method come from closed lists.
- **Bounded models:** the model is normalized to a closed shape (a known
  provider prefix and a short id) or recorded as `other` or `unknown`. A
  workspace can add at most 20 distinct models a day.
- **No content:** there is no field for an argument, a path, a query, a tool
  name or an answer.

The model is known only where a connection says. The built-in agent knows its
own; the desktop app can send `X-Context-Model`; external MCP clients send
nothing, and their rows say `unknown`.

## Premium only, and gated in the control plane

`recordHourly` writes nothing for a workspace whose plan is not paying. The
gateway does not know plans, so it reports for everyone and the control plane
drops. A free workspace keeps the daily counters it always had. Since
2027-01-02 the control plane says when it keeps nothing for a workspace, and the
gateway stops sending that workspace's breakdown for an hour (`usage/batch.js`),
so history starts within an hour of a workspace upgrading.

The daily totals by client family are gateway points for every workspace since
2027-01-02 ([call-counts](./call-counts.md)), and the staff report reads only
the ones of workspaces that are paying when it is read.

## Attribution

A call is counted once, in the workspace it was routed to, under the caller's
grant. A move across contexts counts its tokens in the destination. A refusal
before routing (including a context the caller cannot reach) is counted in the
connection's own workspace, so a caller can never make a figure appear in a
workspace it cannot access.

## Retention and deletion

Hourly rows are kept 400 days (a year of heatmap, with slack) and pruned by an
hourly cron. Unlike the daily counters, they are deleted with their workspace: they
name the agents and models a customer used, hour by hour, which is theirs and
not ours to keep.

## What the admin dashboard sees

Platform-wide daily totals of tokens into Context, tokens out of it and tool
calls, by client family (Claude, ChatGPT, Codex, Gemini, other), across Premium
workspaces. No workspace, person, model or hour. The calls are counted over the
same Premium workspaces as the tokens, failed calls included, so tokens per call
divides like by like.

The Activity tab draws them as one Token usage panel, not as Events rows:

- **Headline numbers:** tokens in, tokens out, and tokens returned per tool
  call, each against the period before.
- **Per call, stacked by agent:** daily stacked bars where each agent's
  segment is its tokens out over all of that day's calls. The segments add up
  to the overall average. A stack of each agent's own average would not, so
  each agent's own average lives in the table instead.
- **Tokens out, stacked by agent:** daily stacked bars on the same axis.
- **By agent:** calls, tokens in, tokens out, out per call, and share of out.

A workspace that opts in to sharing will expose its full breakdown to the admin
view; that switch is a later change.

## Tests that fail if this is reversed

- `apps/convex/__tests__/usageHourly.test.ts`
- `apps/mcp/test/usageReporting.test.mjs` (the breakdown section)
- `apps/convex/__tests__/usageCounts.test.ts` (the paying alone)
- `apps/mcp/test/tokens.test.mjs`
- `apps/mobile/__tests__/adminTokens.test.ts`
