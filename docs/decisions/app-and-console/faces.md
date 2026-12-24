# People are drawn as faces, never initials

Decided by the owner, 2026-09-28: everywhere a person appears (owner column,
the people on a note, typing flags, comments, the share dialog, the activity
bar, your own account button) they are drawn as a face, and two-letter
initials ("SE", "SH") are gone.

- **The order is fixed**: a photo the person uploaded, then their personal
  workspace's icon (an emoji, or its photo), then a brush drawing.
- **The default face is a brush drawing on a colour, both picked from the
  handle** (Dev, 2026-12-24, replacing the Supa mark: "lets not use supa cards
  anymore. maybe we can make a set list of context styled icons?"). Sixteen
  drawings of plain things (`personDrawings.ts`) on nine grounds
  (`DEFAULT_FACE_GROUNDS`), picked by a fixed FNV-1a hash of the lowercase
  handle, mixed by Murmur3's finaliser, because a colour is picked from its low
  bits and FNV alone put short handles on one colour. The same person is the
  same picture on every device, forever, and cannot change it except by choosing
  one. The drawings have no eyes: a bot is a drawn character with eyes and no
  circle, and that is how the two are told apart. The DOM and the map draw them
  from SVG data URLs, so the phone editor's bundle needs no asset loader.
- **An uploaded photo is kept by the control plane**, in Convex file storage
  (`accountPhotos`), not in a bucket. It is a fact about the account, like its
  name, made to be shown to others, and not part of any context, so the exit
  promise loses nothing. Keeping it here is the point: it shows while the
  person's own bucket is offline or unverified, which a workspace icon photo
  (content, in the bucket) cannot promise. It is deleted with the account.
- **You see the faces of people you share a workspace with, and your own**
  (`functions/faces.ts`). A stranger's handle resolves to nothing, like a
  handle nobody holds. A photo URL is a Convex storage capability URL, so a
  co-member who copies it could pass it on; that is the same exposure as any
  avatar and is accepted.
- **Reading another person's workspace icon photo takes a person, never a
  leaf**, and reads the leaf off that person's own row, like
  `workspaceIconPhoto`.
- **An agent is always a robot**, in the pile, on its typing flag and on its
  comments, never a person's face, its owner's included (the owner,
  2026-09-28): the robot is how you tell at a glance it is not a person. Whose
  agent it is stays in the flag's hover title and the pile's list.
- **A homepage visitor keeps the visitor silhouette**: no name, no face.

Reversing it re-adds the initials the owner asked to remove. The checks that
fail are `apps/convex/__tests__/faces.test.ts` (who sees whose, the order,
upload checks, deletion with the account) and `apps/mobile/__tests__/faces.test.ts`
(the pinned hash, no letters in the editor's DOM, an agent is a robot), and
`apps/mobile/__tests__/presence/caret*.test.ts` (an agent's flag is a robot).
