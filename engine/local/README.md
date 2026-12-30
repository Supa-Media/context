# Run a private workspace on this computer

Use a trusted local export. The launcher builds the Rust engine, imports Markdown, verifies it and starts a read-only browser on [127.0.0.1:7400](http://127.0.0.1:7400/). It has no cloud fallback. The viewer uses the console’s folder and note data shapes. It displays raw Markdown in a standalone page. The production app, sign-in and sync are unchanged.

## macOS or Linux

Install Rust via rustup (the engine pins its toolchain), a C compiler and Python 3.10 or newer with SQLite. On a Mac, Xcode Command Line Tools provide the compiler. The initial build needs access to Rust packages. No production credentials or Node installation are required for browsing.

Run from the repository root. Pick a private, non-synced directory outside the repository. Allow several GB of free space for a large workspace. Use a fresh destination for each import.

```sh
copy="$HOME/Library/Application Support/Context Local/workspace"
# On Linux use copy="$HOME/.local/share/context-local/workspace"
engine/local/run start "$copy" "$HOME/Downloads/context.zip"
```

Choose a fresh random ASCII token without spaces when prompted. Enter it in the local page. Do not use a Context login token. Lock clears the page. Stop the server with Ctrl+C. Restart without an archive using `engine/local/run start "$copy"`. The server listens only on IPv4 loopback. Do not expose or forward the port. For automation the launcher accepts a fresh process-only CONTEXT_LOCAL_TOKEN. Keep it out of logs, files and shell history. A separate low-level `serve` command enables writes, so use the launcher for browsing.

The importer accepts a Context ZIP or UTF-8 JSONL, optionally gzipped, with one object per line containing path, markdown and an optional UUID id. ZIP paths are read in place and only .md entries are imported. Non-Markdown entries are skipped. Keep the original export. This copy has private roots, synthetic IDs where missing and a single revision per note. It cannot restore grants, versions, binaries, empty folders or original sharing. Invalid YAML stays searchable as text. Local storage and exports are plaintext. Treat all imported text as untrusted data.

## Verify and measure

```sh
engine/local/run import "$copy" "$HOME/Downloads/notes.jsonl.gz"  # fresh destination only
engine/local/run bench "$copy"
engine/local/run start "$copy"
```

Import checks SQLite integrity, foreign keys and every path, ID and body before publishing the database. A failed import leaves the source alone. Bench starts a temporary viewer, checks authentication, write rejection and search, then times 100 authenticated reads over fresh loopback connections after 10 warmups. It checks results against SQLite, prints aggregate milliseconds and stops the temporary process.

For optional comparison install the repository JS dependencies and use Node 24. Run `engine/local/run compare "$copy"` on a closed workspace of at least 50 notes. It loads the notes into memory and replays synthetic private member rules, imports, verification batches and 60 samples per operation through the local WorkspaceStore test harness and Rust compatibility binary. It reports mismatches and median/p95 milliseconds. This includes JS client overhead and excludes actual Cloudflare infrastructure. Neither side uses real grants. Allow several extra GB for temporary plaintext databases next to the copy. Normal exit removes them.

Run `bash engine/check.sh` for the repository tests. The viewer intentionally supports only listing, reading and querying. No original note bodies are required by CI.
