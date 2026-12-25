# Releasing the Rust app, and the way back to Electron

Up: [the desktop shell](../desktop.md). Written by Claude, Dec 24, 2026
(SUPA-345).

## Two runs, and the second builds nothing

`Deploy Desktop` with `app: rust-release` builds, signs and checks the Mac apps
and the Linux packages, and keeps them for 14 days. Nobody else sees them. After
they have been tried, `app: rust-publish` with `publish: true` and
`signed_run: <that run>` makes the GitHub Release out of those files.

A release that builds again would ship something nobody tried. So
`packaging/publish.sh` compiles nothing, and refuses unless the run is that
workflow, started by hand on `main`, and succeeded, from a commit that is on
`main`, with the eight files expected, all of one version, above every version
released before. A branch could change the workflow that signs, and nobody checks
a Linux file's signature, so an unmerged branch's run is never released. On a Mac
first, `packaging/check-signed.sh` checks that the app in each of the four files
is signed as the released app is and notarized, and that the disk images'
signatures hold, and only those exact files go out.
`publish.test.mjs` tries each refusal.

- The version is `<major>.<minor>.<run number>`, as for Electron, and from the
  same workflow. So any later release of either app has the higher number.
- The Mac update file is `latest-mac.yml`, in electron-builder's shape, because
  the installed Electron apps read it once more to get here.
- Linux apps have never updated themselves. People there download again, and the
  `.deb` replaces the Electron one because both are the package `context`.
- Nothing is released for Windows until it is signed.

## The way back

The Rust app copies what the Electron app kept and never changes or deletes it
(`~/Library/Application Support/@context/desktop`), and it installs any newer
app our certificate signed. So the way back is an ordinary Electron release:
`Deploy Desktop` with `app: electron` and `publish: true`, on `main`. Its number
is higher, so Rust apps take it as their update, within hours or from "Check for
Updates". A signing run proves each time that the two apps accept each other's
signature.

For one person: quit Context, download the Electron app from the v0.2.4 release,
and put it over the one in Applications. It would update itself to the Rust app
again, so publish an Electron release if more than one person needs it.

What does not go back by itself:

- **Signing in.** The sign-in moved to the Rust app, so the old app asks again.
- **What was made in the Rust app and never sent**, such as a meeting recorded
  offline. It stays in `~/Library/Application Support/lc.context.desktop`, and
  goes out when the Rust app next opens online. Notes that were saved are in the
  workspace, and both apps show them.

## Messages is not in the first release

The Rust app reads Messages on request instead of backing them up, and that has
not been tried on a real Mac yet. Only Context Preview has it on
(`reads_messages` in `app/src/services.rs`), and only as installed: with its own
folder, Context's page and a connection to Context's server. In the released app
no line is opened and nothing is copied. What the Electron app backed up stays in
the workspace, where it can still be read and deleted.

## Context Preview leaves a run only sealed

This repository is public, so anybody signed in to GitHub can download what a run
carries, and Context Preview reads Messages. `deploy-desktop.yml` with
`app: rust-preview` therefore attaches it encrypted to the one person it is for
(`seal_to`, a public key from `packaging/seal.mjs keys`), and the unsigned app that
passes between its two jobs is encrypted to a key made on the signing machine for
that run. With no key it stops, and no other upload is allowed
(`seal.test.mjs`). Bug Basher set these terms on 2026-12-25.

The same run checks the very zip it hands over: opened as installed, it looks in
the Messages folder, and with a folder of its own it does not. Main's packaging
run does that to an unsigned one and keeps no copy. A check that finds nothing in
the released app would otherwise prove nothing.

The check watches the files the app opens (`eslogger`), and not macOS's privacy
log. GitHub's Macs have System Integrity Protection off, so any app reads Messages
there without a request, and the log stayed empty for a preview that did look
(2026-12-25). For the same reason no run there shows the Full Disk Access
question itself: only a person's Mac does.
