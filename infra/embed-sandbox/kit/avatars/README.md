# Bot avatars for live mocks

A mock draws a bot's face by its handle: `ContextUI.Face({ handle: "grok-bot" })`.
The kit serves every `<handle>.webp` in this folder at `/kit/faces/avatars/`,
from the sandbox's own origin, so a mock never reads a picture from anywhere
else.

- Name the file by the bot's handle as the app keys it (`botKey`: lowercase,
  words joined by hyphens), for example `grok-bot.webp`.
- Resize it to 64 by 64 first and save it as webp; the build refuses a file
  over 12 KB.
- This repository is public. Add only a picture the workspace that owns the
  bot has chosen to publish: a bot's logo in a workspace is team content until
  then.
- Run `node scripts/build-mock-kit.mjs` and commit `kit.generated.js` with it.

A handle with no picture here falls back as the app does: a person is the
Supa mark on the ground their handle picks, a bot (`bot: true`) its initial on
a tile.
