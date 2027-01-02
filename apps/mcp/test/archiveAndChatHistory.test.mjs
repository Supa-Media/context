import {
  check,
  call,
  succeeded,
  objects,
  isGone,
  storedText,
  setEnforceOneUseBodies,
  controlPlane,
  contextStore,
  WORKSPACE_ID,
} from "./harness.mjs";
import { withLogicalDelete } from "../src/store/logicalDelete.js";

export async function runArchiveAndChatHistoryChecks() {
  // The tree holds live notes, as the control plane's copy does: a delete leaves a marker in the bucket, which it never holds.
  controlPlane.serveTree(WORKSPACE_ID, withLogicalDelete(contextStore));
  // -- archive
  await call("priv-token", "set_visibility", { path: "1-projects/togather/notes.md", visibility: "private" });
  const arch = await call("priv-token", "archive_note", { path: "1-projects/togather/notes.md" });
  const privateArchiveKey = [...objects.keys()].find((key) => key.endsWith("/1-projects/togather/notes.md"));
  check(
    "archive preserves private ACL without a privacy-named folder",
    !arch.isError &&
      privateArchiveKey?.startsWith("4-archive/") &&
      !privateArchiveKey.startsWith("4-archive/private/") &&
      (await call("team-token", "read_note", { path: privateArchiveKey }))?.isError &&
      isGone("1-projects/togather/notes.md")
  );
  await call("pub-token", "write_note", { path: "1-projects/togather/probe.md", content: "temporary probe" });
  const probeRead = (await call("pub-token", "read_note", { path: "1-projects/togather/probe.md" }))?.content?.[0]?.text;
  const probeEtag = probeRead?.match(/etag: (\S+)/)?.[1];
  const publicArchiveWithoutEtag = await call("pub-token", "archive_note", {
    path: "1-projects/togather/probe.md",
  });
  check("team archive requires etag", publicArchiveWithoutEtag.isError && objects.has("1-projects/togather/probe.md"));
  const publicArchive = await call("pub-token", "archive_note", {
    path: "1-projects/togather/probe.md",
    expected_etag: probeEtag,
  });
  const publicArchiveKey = [...objects.keys()].find((key) => key.endsWith("/1-projects/togather/probe.md"));
  check(
    "team archive retracts into team-visible recoverable archive",
    !publicArchive.isError &&
      publicArchiveKey?.startsWith("4-archive/") &&
      !publicArchiveKey.startsWith("4-archive/team/") &&
      isGone("1-projects/togather/probe.md")
  );

  // -- proposals were removed (the owner, 2026-11-03): no tool files, lists, reads or approves one
  for (const tool of ["propose_note", "list_proposals", "read_proposal", "review_proposal"]) {
    const gone = await call("priv-token", tool, { path: "2-areas/private/apps/example.md", content: "x", reason: "x", id: "x", action: "approve" });
    check(`${tool} is no longer a tool`, gone.isError && !objects.has("2-areas/private/apps/example.md"));
  }

  // -- privacy-aware chat history archives
  const privateChatArchive = await call("priv-token", "save_context", {
    platform: "codex",
    history: "## User\nBuild the Workspace.\n\n## Assistant\nDone.",
    completeness: "full-visible-transcript",
    title: "Private Codex transcript",
    session_id: "thread-private-1",
  });
  const privateChatPath = privateChatArchive.content[0].text.match(/saved: (\S+)/)?.[1];
  check(
    "private connection defaults chat history to private",
    !privateChatArchive.isError &&
      privateChatPath?.startsWith("4-archive/chat-history/codex/") &&
      storedText(privateChatPath).includes('visibility: "private"') &&
      storedText(privateChatPath).includes('completeness: "full-visible-transcript"')
  );
  const publicReadPrivateChat = await call("pub-token", "read_note", { path: privateChatPath });
  check("team connection cannot discover private chat history", publicReadPrivateChat.isError && publicReadPrivateChat.content[0].text === "not found");

  const privatePublishedChat = await call("priv-token", "save_context", {
    platform: "chatgpt",
    history: "## User\nPublish this chat.\n\n## Assistant\nPublished.",
    visibility: "team",
    confirm_team_publish: true,
    completeness: "available-context",
  });
  const privatePublishedPath = privatePublishedChat.content[0].text.match(/saved: (\S+)/)?.[1];
  check(
    "personal connection can explicitly publish a chat archive to team visibility",
    !privatePublishedChat.isError &&
      privatePublishedPath?.startsWith("4-archive/chat-history/chatgpt/") &&
      succeeded(await call("pub-token", "read_note", { path: privatePublishedPath }))
  );

  const publicChatArchive = await call("pub-token", "save_context", {
    platform: "claude",
    history: "## User\nTeam by default?\n\n## Assistant\nYes.",
  });
  const publicChatPath = publicChatArchive.content[0].text.match(/saved: (\S+)/)?.[1];
  check(
    "team connection defaults chat history to team and labels partial context",
    !publicChatArchive.isError &&
      publicChatPath?.startsWith("4-archive/chat-history/claude/") &&
      storedText(publicChatPath).includes('visibility: "team"') &&
      storedText(publicChatPath).includes('completeness: "available-context"')
  );

  const publicPrivateChat = await call("pub-token", "save_context", {
    platform: "claude",
    history: "## User\nMake this one private.\n\n## Assistant\nIt cannot be.",
    visibility: "private",
    completeness: "full-visible-transcript",
  });
  check(
    "a team connection asking for a private chat archive is refused, and nothing is filed or queued",
    publicPrivateChat.isError &&
      publicPrivateChat.content[0].text.startsWith("permission denied:") &&
      ![...objects.keys()].some((key) => key.startsWith(".context/proposals/"))
  );

  // archive_chat must respect the folder default the way write_note does. Make
  // one platform's archive folder private and check that a team connection can no
  // longer plant a team-visible note in it.
  const notionFolderDry = await call("priv-token", "set_folder_visibility", {
    path: "4-archive/chat-history/notion",
    visibility: "private",
    dry_run: true,
  });
  const notionPrivacyEtag = notionFolderDry.content[0].text.match(/privacy_etag: (\S+)/)?.[1];
  const notionFolderApply = await call("priv-token", "set_folder_visibility", {
    path: "4-archive/chat-history/notion",
    visibility: "private",
    expected_privacy_etag: notionPrivacyEtag,
  });
  check(
    "a folder default can be tightened to private for the archive_chat check",
    !notionFolderApply.isError
  );
  const teamArchiveIntoPrivateFolder = await call("pub-token", "save_context", {
    platform: "notion",
    history: "## User\nLand this in a private-default folder.\n\n## Assistant\nShould not.",
  });
  check(
    "archive_chat refuses a team connection writing into a private-default folder",
    teamArchiveIntoPrivateFolder.isError &&
      ![...objects.keys()].some(
        (key) => key.startsWith("4-archive/chat-history/notion/") && !key.startsWith(".")
      )
  );
  check(
    "and refuses it with the same permission error write_note uses, naming no path",
    teamArchiveIntoPrivateFolder.content[0].text.startsWith("permission denied:") &&
      !teamArchiveIntoPrivateFolder.content[0].text.includes("4-archive/chat-history") &&
      !teamArchiveIntoPrivateFolder.content[0].text.includes("notion")
  );
  const personalArchiveIntoPrivateFolder = await call("priv-token", "save_context", {
    platform: "notion",
    history: "## User\nOwner archives here.\n\n## Assistant\nFine.",
  });
  check(
    "a personal connection still archives into its own private folder",
    !personalArchiveIntoPrivateFolder.isError &&
      /saved: 4-archive\/chat-history\/notion\//.test(
        personalArchiveIntoPrivateFolder.content[0].text
      )
  );

  // -- move note / folder
  const portableRead = (await call("pub-token", "read_note", { path: "1-projects/portable/a.md" }))?.content?.[0]?.text;
  const portableEtag = portableRead?.match(/etag: (\S+)/)?.[1];
  setEnforceOneUseBodies(true);
  const moveNote = await call("pub-token", "move_note", {
    source: "1-projects/portable/a.md",
    destination: "1-projects/portable/renamed.md",
    expected_source_etag: portableEtag,
  });
  setEnforceOneUseBodies(false);
  check(
    "team move_note moves within team scope with a production one-use body",
    !moveNote.isError && objects.has("1-projects/portable/renamed.md") &&
      isGone("1-projects/portable/a.md")
  );
  const staleFetchAfterRename = await call("pub-token", "fetch", {
    id: "1-projects/portable/a.md",
  });
  check(
    "fetch forwards an old path after its source becomes a logical-delete marker",
    succeeded(staleFetchAfterRename) &&
      staleFetchAfterRename.content[0].text.includes("portable a")
  );
  const moveConflict = await call("pub-token", "move_note", {
    source: "1-projects/portable/renamed.md",
    destination: "1-projects/portable/existing.md",
  });
  check("move_note refuses destination overwrite", moveConflict.isError && objects.has("1-projects/portable/renamed.md"));
  // A folder moves whole, as one change of rows, and a private island the caller
  // cannot see travels inside it, still private (`moveWholeFolder.test.mjs`).
  // The answer counts and names only what the caller could see: saying more
  // would tell a team connection that something unreadable is in there.
  const mixedMove = await call("pub-token", "move_folder", {
    source: "1-projects/mixed",
    destination: "1-projects/mixed-dest",
  });
  check(
    "team move_folder moves a tree with a private island whole, naming and counting nothing hidden",
    !mixedMove.isError &&
      !/private|secret|hidden/.test(mixedMove.content[0].text) &&
      mixedMove.content[0].text.includes("(1 objects)") &&
      objects.has("1-projects/mixed-dest/public.md") &&
      isGone("1-projects/mixed/public.md")
  );
  check(
    "the private island travels with its folder",
    objects.has("1-projects/mixed-dest/private/secret.md") && isGone("1-projects/mixed/private/secret.md")
  );
  check(
    "the visible half stays team-readable and the island stays unreadable, at its old name and its new one",
    succeeded(await call("pub-token", "read_note", { path: "1-projects/mixed-dest/public.md" })) &&
      (await call("pub-token", "read_note", { path: "1-projects/mixed-dest/private/secret.md" }))?.isError === true &&
      (await call("pub-token", "read_note", { path: "1-projects/mixed/private/secret.md" }))?.isError === true
  );

  // The oracle itself. `1-projects/mixed-dest/private` is private, as it was. A
  // team caller must not be able to tell that folder apart from one that was
  // never created: both are "not found", byte for byte. dry_run makes the
  // question free to ask, so any difference is walkable across the whole tree.
  const onlyPrivateProbe = await call("pub-token", "move_folder", {
    source: "1-projects/mixed-dest/private",
    destination: "1-projects/probe-dest",
    dry_run: true,
  });
  const neverExistedProbe = await call("pub-token", "move_folder", {
    source: "1-projects/no-such-folder-at-all",
    destination: "1-projects/probe-dest",
    dry_run: true,
  });
  check(
    "team move_folder dry_run cannot distinguish an all-private folder from a missing one",
    onlyPrivateProbe.isError &&
      neverExistedProbe.isError &&
      onlyPrivateProbe.content[0].text === neverExistedProbe.content[0].text
  );
  check(
    "the private-only probe changed nothing",
    objects.has("1-projects/mixed-dest/private/secret.md")
  );
  // A personal connection still sees and moves the whole tree, islands included.
  const personalIslandMove = await call("priv-token", "move_folder", {
    source: "1-projects/mixed-dest",
    destination: "1-projects/mixed-personal",
  });
  check(
    "personal move_folder still moves a tree a team connection could only half-see",
    !personalIslandMove.isError &&
      objects.has("1-projects/mixed-personal/private/secret.md") &&
      isGone("1-projects/mixed-dest/private/secret.md")
  );
  const privateFolderMove = await call("priv-token", "move_folder", {
    source: "1-projects/private-folder",
    destination: "1-projects/private-folder-renamed",
  });
  check(
    "personal move_folder moves a private tree without reducing privacy",
    !privateFolderMove.isError &&
      objects.has("1-projects/private-folder-renamed/a.md") &&
      isGone("1-projects/private-folder/a.md") &&
      (await call("team-token", "read_note", { path: "1-projects/private-folder-renamed/a.md" }))?.isError
  );
  check(
    "a folder move writes no history snapshot",
    ![...objects.keys()].some((key) => key.startsWith(".history/"))
  );
  // Back to the bucket itself, as the shared fixture serves it, for the suites after this one.
  controlPlane.serveTree(WORKSPACE_ID, contextStore);
}
