# One bot run: Claude Code or Codex, as a user without root, in a container that lives only for that run.
# The official node image from AWS's public mirror of Docker Hub's library: the deploy runner's Docker Hub sign-in
# began failing on 2026-12-16 (401, then a 429 lockout), and this mirror needs no sign-in.
FROM public.ecr.aws/docker/library/node:24-trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git coreutils util-linux sudo jq \
  && rm -rf /var/lib/apt/lists/*
# GitHub's CLI, from its official apt repository. It starts with a placeholder token (GH_TOKEN); the runner's outbound
# intercept puts the run's own installation token on each request, so the container never holds it.
RUN apt-get update \
  && apt-get install -y --no-install-recommends wget \
  && mkdir -p -m 755 /etc/apt/keyrings \
  && wget -nv -O /etc/apt/keyrings/githubcli-archive-keyring.gpg https://cli.github.com/packages/githubcli-archive-keyring.gpg \
  && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends gh \
  && apt-get purge -y wget && apt-get autoremove -y \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g @anthropic-ai/claude-code@2 @openai/codex@0.177.4 && npm cache clean --force

# ── Browser: headless Chromium with Playwright, for screenshot runs of an app the bot serves on localhost ──
# The browsers go to /opt/pw-browsers, readable by the bot user; the version is pinned so a rebuild is the same image.
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
RUN npm install -g playwright@1.66.0 \
  && npx playwright install --with-deps chromium \
  && chmod -R a+rX /opt/pw-browsers \
  && npm cache clean --force \
  && rm -rf /var/lib/apt/lists/*
# The base image's `node` user holds uid 1000; the bot takes its place.
RUN userdel -r node; useradd --create-home --uid 1000 --shell /bin/bash bot \
  && groupadd --gid 1001 agy \
  && useradd --system --uid 1001 --gid 1001 --no-create-home --shell /usr/sbin/nologin -G bot agy \
  && mkdir -p /home/bot/work \
  && chown -R bot:bot /home/bot \
  && chmod 0750 /home/bot \
  && chmod 2775 /home/bot/work

ENV DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1

# Node 22 LTS next to the default Node 24 (on PATH for context and the bot harnesses). Used only by
# `PATH=/opt/node22/bin:$PATH scripts/local-check.sh` in Supa-Media/tex, which requires Node 22 (CI runs Node 22).
# Decision: Antigravity (CTO), 2026-12-16; see docs/decisions/app-and-console/bot-runner.md. Pinned release, SHA-256 checked.
RUN curl -fsSL "https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-x64.tar.gz" -o /tmp/node22.tar.gz \
  && echo "041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463  /tmp/node22.tar.gz" | sha256sum -c - \
  && mkdir -p /opt/node22 \
  && tar -xzf /tmp/node22.tar.gz -C /opt/node22 --strip-components=1 \
  && rm /tmp/node22.tar.gz \
  && /opt/node22/bin/node --version | grep -q '^v22\.'
# Node 22 is also reachable by name on the default PATH, so a bot that checks `node --version` (Node 24) and stops
# still finds it: `node22 --version`, or `with-node22 <command>` to run a command with Node 22 first on PATH
# (`with-node22 scripts/local-check.sh` in Supa-Media/tex). Default `node` stays Node 24. Linus (CTO), 2026-12-17.
RUN ln -s /opt/node22/bin/node /usr/local/bin/node22 \
  && printf '%s\n' '#!/bin/sh' '# Run a command with the bot runner'\''s Node 22 (/opt/node22) first on PATH.' 'PATH="/usr/local/lib/heavy-lock/bin:/opt/node22/bin:$PATH"' 'export PATH' 'exec "$@"' > /usr/local/bin/with-node22 \
  && chmod 755 /usr/local/bin/with-node22 \
  && node22 --version | grep -q '^v22\.' \
  && with-node22 node --version | grep -q '^v22\.' \
  && node --version | grep -q '^v24\.'

# Official Linux CLI. Pin both the release and the vendor SHA-512.
RUN curl -fsSL "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.31-6688508300099584/linux-x64/cli_linux_x64.tar.gz" -o /tmp/agy.tar.gz \
  && echo "b9ac5518d117a83a2e785a9d8e82f923a3b90fc2babf412fce90d374d82627a1b40e3b54896420e70b2cb2ecbdd92ba83f14b1400ca543d377da1ade3437bb9b  /tmp/agy.tar.gz" | sha512sum -c - \
  && tar -xzf /tmp/agy.tar.gz -C /usr/local/bin antigravity \
  && chmod 755 /usr/local/bin/antigravity \
  && ln -s /usr/local/bin/antigravity /usr/local/bin/agy \
  && rm /tmp/agy.tar.gz
# Isolate Antigravity's restored Google profile (AGY_HOME, 0700 agy:agy) from BOT_USER (uid 1000).
# Only the fixed wrapper below can run as agy, and sudo resets the environment except for the explicit allowlist.
RUN printf '%s\n' \
      '#!/bin/sh' \
      'set -eu' \
      'case "${1:-}" in' \
      '  ""|probe|helper) ;;' \
      '  *) echo "agy-run: disallowed argument" >&2; exit 2 ;;' \
      'esac' \
      'if [ "$#" -gt 1 ]; then echo "agy-run: too many arguments" >&2; exit 2; fi' \
      'export HOME="/tmp/agy-private"' \
      'umask 002' \
      'exec /usr/local/bin/node /usr/local/lib/agy-headless.mjs "$@"' \
      > /usr/local/bin/agy-run \
  && chmod 0755 /usr/local/bin/agy-run \
  && chown root:root /usr/local/bin/agy-run \
  && printf '%s\n' \
      'Defaults!/usr/local/bin/agy-run env_reset' \
      'Defaults!/usr/local/bin/agy-run env_keep += "MODEL SSL_CERT_FILE GRPC_DEFAULT_SSL_ROOTS_FILE_PATH HTTPS_PROXY HTTP_PROXY NO_PROXY INBOX_BOT INBOX_HELPER_LIMIT SLOW_INBOX_READ NODE_EXTRA_CA_CERTS HELPER_WORKTREE"' \
      'bot ALL=(agy) NOPASSWD: /usr/local/bin/agy-run' \
      > /etc/sudoers.d/agy-run \
  && chmod 0440 /etc/sudoers.d/agy-run \
  && chown root:root /etc/sudoers.d/agy-run \
  && visudo -cf /etc/sudoers.d/agy-run \
  && test "$(id -u agy):$(id -g agy)" = "1001:1001" \
  && id -Gn agy | grep -qw bot \
  && su -s /bin/sh agy -c 'test -x /usr/local/bin/agy && test -x /usr/local/bin/agy-run'
COPY src/helperPool.mjs src/worktrees.mjs src/helperWorktrees.cjs src/managedHelperNote.mjs src/helperMessages.mjs src/threads.mjs src/threadSteps.mjs src/waits.mjs src/threadWaits.mjs src/threadMessages.mjs src/threadRecords.mjs src/scrub.mjs src/oomVictims.mjs src/agy-profile.mjs src/agy-headless.mjs src/agy-inbox.mjs src/personFirst.mjs src/humanReplyPlan.mjs src/humanReply.mjs src/replyEnds.mjs src/budget.mjs src/steers.mjs src/coordinatorLedger.mjs src/keepBusy.mjs src/blockers.mjs src/threadMore.mjs src/workHints.mjs src/coordinator.mjs src/coordinatorWake.mjs src/coordinatorTools.mjs src/coordinatorModels.mjs src/codexUsage.mjs src/coordinatorRelay.mjs src/peopleNote.mjs src/midTurnPeople.mjs src/texPool.mjs /usr/local/lib/
COPY src/work.mjs /usr/local/lib/context-work.mjs
# SUPA-325: the command a helper keeps its checklist with, the same in every harness.
RUN printf '%s\n' '#!/bin/sh' 'exec node /usr/local/lib/threadSteps.mjs "$@"' > /usr/local/bin/thread-steps && chmod 755 /usr/local/bin/thread-steps
# And the one a thread messages another thread of its bot with (`threadMessages.mjs`).
RUN printf '%s\n' '#!/bin/sh' 'exec node /usr/local/lib/threadMessages.mjs "$@"' > /usr/local/bin/thread-message && chmod 755 /usr/local/bin/thread-message
# SUPA-309: pnpm, npm, npx and yarn go through the box-wide build lock, so heavy commands (install, test, typecheck,
# build, export) take turns while several helpers are on code steps. The lock takes the commands' own names in
# /usr/local/bin, which is first on the box's PATH and on the PATH a login shell sets (`bash -lc`, as Codex runs
# commands); the real ones move to /usr/local/lib/heavy-lock/real. `with-node22` puts heavy-lock/bin first, so Node 22's
# npm goes through it too.
# SUPA-317: tsc, vitest, jest and expo too, so a typecheck, a full test run or an export by its own name takes a heavy
# slot; the real one is found on PATH after this or in the repository's node_modules/.bin. `light-run` starts each
# helper when the box's memory bound allows one more (`helperPool.mjs`).
COPY src/heavy-lock.sh /usr/local/lib/heavy-lock/heavy-lock.sh
RUN chmod 755 /usr/local/lib/heavy-lock/heavy-lock.sh \
  && mkdir -p /usr/local/lib/heavy-lock/real /usr/local/lib/heavy-lock/bin \
  && ln -s /usr/local/lib/heavy-lock/heavy-lock.sh /usr/local/lib/heavy-lock/light-run \
  && for name in pnpm npm npx yarn tsc vitest jest expo; do \
       if [ -e /usr/local/bin/$name ]; then ln -s "$(readlink -f /usr/local/bin/$name)" /usr/local/lib/heavy-lock/real/$name && rm /usr/local/bin/$name; fi; \
       ln -s /usr/local/lib/heavy-lock/heavy-lock.sh /usr/local/bin/$name; \
       ln -s /usr/local/lib/heavy-lock/heavy-lock.sh /usr/local/lib/heavy-lock/bin/$name; \
     done \
  && npm --version > /dev/null && npx --version > /dev/null \
  && with-node22 npm --version | grep -q '^1[01]\.'
USER bot
WORKDIR /home/bot/work
# The Durable Object runs each command with exec(); the container itself only stays up.
CMD ["sleep", "infinity"]
