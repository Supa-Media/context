# One bot run: Claude Code or Codex, as a user without root, in a container that lives only for that run.
FROM node:24-trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git coreutils util-linux \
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
  && mkdir -p /home/bot/work \
  && chown -R bot:bot /home/bot

ENV DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1

COPY src/work.mjs /usr/local/lib/context-work.mjs
USER bot
WORKDIR /home/bot/work
# The Durable Object runs each command with exec(); the container itself only stays up.
CMD ["sleep", "infinity"]
