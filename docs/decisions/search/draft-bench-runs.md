# A search draft is benched in seconds, by the gateway

### A Lab draft is benched on the standing bench objects by the gateway, with no GitHub job

**Decided:** Dev2, 2026-11-23: "a change to search should be a lab change and a run of the benchmarks in the sandbox, less than a minute".

A Search bench run from the Lab's Evals goes through a GitHub job (`lab-eval-run.yml`). Checkout, install and reporting take about five minutes, but the standing bench objects answer every search in seconds. That job now also leaves the cases it asked beside the objects, by bench (`apps/mcp/src/searchBench/plans.js`). These are its world, its copies, and each case's query, home and expected notes.

`tex_dev` `search_bench { draft?, bench? }` (the bench route's `run` op, with the draft's graph or search config) then asks those kept cases again with no GitHub job and no load. It runs on main's search config and on the draft's, and every copy's share goes through a runner object of its own (`searchBench/run.js`), so no single Worker request carries every search. It answers right note first, top 5, found, MRR and p50 for both configs. It then lists every case whose rank moved, worst loss first, and the draft's misses with their top three.

The draft reaches the search as `SEARCH_CONFIG_DRAFT` in the bench environment only (`apps/mcp/src/search/config/benchDraft.js`). A real deployment's environment is never a bench one, so no variable there can change how a person's search runs. A draft the schema refuses is refused by the route and ignored by the search.

Never kept: a part handed in from outside (the sealed Test part, `--cases`) or one shard's share. A developer can never read the sealed set through this.

**What a simplification would cost:** benching a draft through GitHub again puts about five minutes back on every try. Letting a real deployment read `SEARCH_CONFIG_DRAFT` would let one variable change every person's search. **Tests:** `apps/mcp/test/benchRoute.test.mjs` "a remote run keeps its cases, and a draft is benched on them next to main with no load and no GitHub" and "only a bench environment searches on a draft config, and only one the schema accepts" (both sabotage-checked).

### The search bench is Context's code (2026-11-29, the Tex split)

**Decided:** the Tex split's "replay on a deployed gateway" design, part (4), and the search harness ruling, option A.

The bench tests Context's search, not Tex, so its door (`POST /tex-lab/bench`), its standing objects (the `SearchBench`
class, bound as `SEARCH_BENCH`; `BenchStore` was retired by `v14-bench-retired`), the search try-out (`op: "try"`) and
the search promote script (`scripts/search-promote-pr.mjs`) live in `apps/mcp/src/searchBench/` and `scripts/`, with
nothing of Tex's. The cases and the runner that asks them live with the Lab in Supa-Media/tex and reach the door over
HTTP: production's for main, a Context pull request's preview for its code. The door admits `lab-eval-run.yml` on main
in Supa-Media/tex or here, each only as its own repository, or a Tex developer's own grant; `try` takes only the
latter, since it searches the caller's own 1:1.

**What a simplification would cost:** moving the door to Tex's Worker puts Context's search code in Tex's repository
again; letting GitHub's token `try` lets a workflow search as a person. **Tests:** `apps/mcp/test/benchRoute.test.mjs`
(a world loaded, cloned and searched; a call reaching another world's objects; the door), `benchOidc.test.mjs` (one
repository's token never speaks for the other's workflow) and `searchTryout.test.mjs` (a try-out records nothing and
takes a person's own grant), each sabotage-checked.
