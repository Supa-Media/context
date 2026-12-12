# One bot run: Claude Code, as a user without root, in a container that lives only for that run.
FROM node:24-trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git coreutils util-linux \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g @anthropic-ai/claude-code@2 && npm cache clean --force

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

USER bot
WORKDIR /home/bot/work
# The Durable Object runs each command with exec(); the container itself only stays up.
CMD ["sleep", "infinity"]
