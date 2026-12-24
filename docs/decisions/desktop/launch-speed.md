# How the Rust app starts fast

_Part of [the desktop shell](../desktop.md)._

Dev asked for an app that is about 100 times faster and smaller. The app's own
code was never the slow part. The time went to downloading the page, running it,
and waiting for the server to say who is signed in. (Claude, for Dev,
2026-12-24.)

### The page starts from files on this computer, and stays `https://context.lc`

After the first launch the app keeps the console's files (`crates/mirror`). The
next launch builds the page's document in Rust and gives it to WebKit with
`https://context.lc/console` as its address. Only the script addresses change,
to `app://console/...`. A newer build is fetched behind the page, for the launch
after.

Loading the whole page from `app://console` looks simpler and signs everybody
out: storage, the sign-in and the gateway's list of allowed origins all belong
to `https://context.lc`. `tests/launch.rs` holds the address and the document.

If a kept script does not run, or nothing is drawn after ten seconds, the page
loads the hosted console once. A page with no network is left alone, because a
reload would only take away what it has.

### The console is not packed into the installer

It would add 3.3 MB to a download of about 3 MB, and be out of date within
hours, since the console ships many times a day. The first launch downloads it
once instead.

### The console opens from this computer before the server confirms the session

This is the largest part of a signed-in launch. The notes, the tree and the page
were on the disk, and the first words still waited for the server to confirm the
session and send the list of workspaces.

In the Rust app `useRememberedContexts` answers with the list this computer
remembers, and the server's list replaces it. It extends the owner's
device-first rule of 2026-11-09, which already covered a note, a list and a
search. Three things bound it:

- A sign-in must still be on the device. Without one, the console's queries
  would go out before anybody had said who is asking.
- Signing out clears the list, and a list read before a sign-out is dropped.
- The server's answer always wins. If it says the session is over, the person
  goes to the sign-in page, as before.

So a person whose access ended can see what is already on their own disk for the
moment before the server answers. That was already true with the network off.

Electron, the phone and the browser are unchanged. `offlineRememberedHook.test.ts`
fails for each bound that is removed.

### One note is read, not the list

Opening a note asked for the list of every note first. The app's store answers
for one note, and the page asks it that way (`mirrorQuickRead.ts`).

### Measuring it

`.github/workflows/desktop-speed.yml` runs the released Electron app and this one
in turn on one Mac runner. Run it by hand, or put the `desktop-speed` label on a
pull request. The runner is a virtual machine, so compare the two apps with each
other and not with a person's Mac.
