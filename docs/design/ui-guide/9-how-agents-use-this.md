# 9. How agents use this guide

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. Part of the [Context UI/UX guide](./README.md). The process is Steve Jobs's call (four checks, yes on Dec 9); look and feel is Sayo's.

**No UI change starts, and no UI pull request merges, without naming the guide sections it follows. Four checks make that automatic, so it never depends on an agent remembering.**

## Before building (every agent, every time)

1. Read this guide's front page and the section for what you are touching. Use only the components in [section 3](./3-components.md) and the tokens in [section 1](./1-foundations.md).
2. If what you need is not in the guide, stop and ask the UI owner (Urkel). A missing component or pattern is a finding; a look question goes to Sayo. Never invent one.
3. Draw the mock first, inside the brief, from the look kit (real tokens and components), light and dark, desktop and phone.
4. Build to the mock, shoot 390 and 1440 (and 1160 beside a panel) in light and dark, and send the pull request to the Mock Verifier. It merges only at 85 or more.

## The four checks

```csv
Check,Where,What it does,Fails when
"1. The pointer",CLAUDE.md and AGENTS.md,"Before any visible change, read docs/design/ui-guide/ and name the sections you followed","Not a check: it is what every coding agent reads first"
"2. The rules in the repo",docs/design/ui-guide/,"The guide's rules as plain text (no mocks); the mocks and review comments stay in the Context project, which leads","A rule changes in code (tokens, components) without the matching guide change"
"3. The PR line",PR description + CI (like Follows:),"A pull request that touches UI paths carries 'UI guide: 3-components, 7-patterns-and-states' or 'UI guide: none (no visible change)', plus its mock and Verifier score","The line is missing, names no section, or says none on a change to UI paths"
"4. The machine checks",scripts/,"Tokens only (check-hand-set-styles), plus: no status pill component and no pill-shaped status","A new hand-set value, or a status drawn as a pill, badge or dot"
```

## How the guide changes

- **The guide leads, the code follows.** A change to a rule edits the guide in the Context project first (with its mock), then this copy and the code in a pull request that names it.
- **Look and feel** (anything a person would call taste): Sayo decides.
- **Scope, order, process and sign-off:** Steve Jobs.
- **Every entry says who decided it and when.** Nothing is "decided" because it is in the code.
