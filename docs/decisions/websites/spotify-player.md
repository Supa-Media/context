# A site can draw Spotify's player

_Asked for by Dev2, 2026-12-31: a church's worship setlist, as the playlist
itself on the page. Part of [Bucket-backed websites](../websites.md)._

**A person pastes the code Spotify gives them.** Spotify's Share menu, Embed,
copies an `<iframe>`. On a line of its own in a page's Markdown, or anywhere in
a layout, it is the player: playlist, album, song, artist, episode or show.

**Nothing of that code is passed through.** `spotifyPlayer`
(`packages/shared/src/siteDesign/spotify.ts`) reads the kind, the 22-character
id, the dark theme and the height, and the frame is written again from those.
The height is a whole number of pixels, held between 80 and 1000 (Dev2,
2026-12-31: a setlist shows every song, where Spotify's usual 352 shows three);
anything else is 352. Every attribute is ours, tracking parameters are dropped, and
the sandbox leaves out `allow-top-navigation`, so the player opens Spotify in a
tab of its own and cannot take the visitor's page away. Site pages are drawn
where people are signed in, so any other frame but
[an Instagram post](./instagram-posts.md) is still dropped with everything in it, and the site check says why.

**The browser holds the same line.** The app's page names what it may frame
(`scripts/web-frame-policy.mjs`), and `https://open.spotify.com/embed/` is the
one address added.

**Only a designed page draws it.** A shared note, a page with no layout and a
chat fetch nothing a writer names, so there the line is a link, "Open in
Spotify". On a designed page the player is loaded from Spotify when it is
scrolled near, and Spotify sees that visit, as on any page with its player.

Another service is its own decision and its own exact address, never a list a
site can add to. `apps/convex/__tests__/spotifyPlayer.test.ts` fails if a
lookalike address, an author's attribute or a top navigation gets through.
