//! The last screen, shown the moment the window opens.
//!
//! The console takes a second or two to start. Until it has drawn, the window
//! shows a picture of what it last had on it. The picture is a copy of
//! somebody's notes, so it is taken only while the page says it may be
//! (`apps/mobile/features/console/lastLook`), it is readable by this account
//! alone, and it is there only while somebody is away from the window: it is
//! deleted when they come back, when a launch has read it, and when the page
//! says no.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::WebviewWindow;

use crate::shell::Shell;
use crate::window;

/// Goes up each time the picture is forgotten, so one that was being taken then
/// is not written afterwards.
static FORGOTTEN: Mutex<u64> = Mutex::new(0);

/// Off in every build people get, until its rules have been tried by somebody
/// who did not write them. `--features last-look` turns it on.
const ON: bool = cfg!(all(target_os = "macos", feature = "last-look"));

const FILE: &str = "last-look";
/// How long quitting waits for the picture.
const PATIENCE: Duration = Duration::from_millis(500);
/// How often a covered page is asked whether it has drawn, and how long the
/// picture stays if it never says so. Clicks do nothing under it.
const ASK_EVERY: Duration = Duration::from_millis(40);
const COVER_AT_MOST: Duration = Duration::from_secs(4);

/// Answers the page's mark, which changes each time it says yes, or nothing.
/// Anything laid over the page is a no, and so are words in a text box, which
/// no save covers, and anything its address asks for besides a note.
const MAY_KEEP: &str = r#"(() => {
  const mark = document.documentElement.getAttribute("data-last-look");
  const plain = location.pathname.startsWith("/console")
    && [...new URLSearchParams(location.search).keys()].every((name) => name === "note");
  const over = document.querySelector('[role="dialog"],[role="alertdialog"],[aria-modal="true"]');
  const typed = [...document.querySelectorAll("input,textarea")].some((box) => box.value && !["checkbox", "radio", "hidden"].includes(box.type));
  return mark && plain && !over && !typed ? mark : "";
})()"#;

/// Whether the page has drawn, or has gone somewhere the picture is not of.
const HAS_DRAWN: &str = r#"document.documentElement.hasAttribute("data-last-look")
  || !/^(\/console|blank$)/.test(location.pathname) ? "yes" : """#;

#[derive(Debug, Clone, PartialEq)]
pub struct Picture {
    /// The page's size, in points.
    pub width: f64,
    pub height: f64,
    pub dark: bool,
    pub jpeg: Vec<u8>,
}

/// With the notes' own copy, in the folder only this account can open.
fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join("offline")
}

fn file(data_dir: &Path) -> PathBuf {
    folder(data_dir).join(FILE)
}

/// One being written. A kill or a full disk can leave it behind.
fn half(data_dir: &Path) -> PathBuf {
    folder(data_dir).join(format!("{FILE}.part"))
}

/// One file, so the picture and its size are never from two launches.
fn write(data_dir: &Path, picture: &Picture) -> io::Result<()> {
    let head = json!({ "width": picture.width, "height": picture.height, "dark": picture.dark });
    let half = half(data_dir);
    let _ = fs::remove_file(&half);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut out = options.open(&half)?;
    writeln!(out, "{head}")?;
    out.write_all(&picture.jpeg)?;
    drop(out);
    // A backup would keep it after the app has deleted it.
    if !system::leave_out_of_backups(&half) {
        let _ = fs::remove_file(&half);
        return Err(io::Error::other("it could not be kept out of backups"));
    }
    fs::rename(half, file(data_dir))
}

fn read(data_dir: &Path) -> Option<Picture> {
    let mut bytes = fs::read(file(data_dir)).ok()?;
    let line = bytes.iter().position(|byte| *byte == b'\n')?;
    let jpeg = bytes.split_off(line + 1);
    let head: Value = serde_json::from_slice(&bytes).ok()?;
    let size = |name: &str| head[name].as_f64().filter(|size| *size >= 1.0);
    Some(Picture {
        width: size("width")?,
        height: size("height")?,
        dark: head["dark"].as_bool()?,
        jpeg,
    })
}

pub fn forget(data_dir: &Path) {
    let mut times = FORGOTTEN.lock().unwrap();
    *times += 1;
    let _ = fs::remove_file(file(data_dir));
    let _ = fs::remove_file(half(data_dir));
}

/// Reads the picture and deletes it, so a launch that ends badly cannot leave
/// it for the one after.
fn take_once(data_dir: &Path) -> Option<Picture> {
    let picture = read(data_dir);
    forget(data_dir);
    picture
}

fn write_unless_forgotten(data_dir: &Path, picture: &Picture, asked_at: u64) -> bool {
    let times = FORGOTTEN.lock().unwrap();
    *times == asked_at && write(data_dir, picture).is_ok()
}

/// The picture is of one page only when the page gave the same answer on both
/// sides of it, and the answer was yes.
fn allowed(before: &str, after: &str) -> bool {
    !before.is_empty() && before == after
}

/// The picture this launch starts on, if there is one to show.
pub fn last(shell: &Shell) -> Option<Picture> {
    // Also when it will not be shown: one from a build that had it on is not left behind.
    let picture = take_once(&shell.data_dir);
    picture.filter(|_| may_keep_any(shell) && shell.flags.link.is_none())
}

/// Without the notes' store the page cannot have a picture deleted, so none is kept.
fn may_keep_any(shell: &Shell) -> bool {
    ON && shell.services().offline.is_some()
}

/// Lays the picture over the page. On the main thread, as the window is made.
pub fn cover(window: &WebviewWindow, picture: Picture) {
    if !system::cover(window, picture) {
        return;
    }
    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        let started = std::time::Instant::now();
        while started.elapsed() < COVER_AT_MOST {
            tokio::time::sleep(ASK_EVERY).await;
            let left = COVER_AT_MOST.saturating_sub(started.elapsed());
            if tokio::time::timeout(left, ask(&window, HAS_DRAWN))
                .await
                .is_ok_and(|answer| !answer.is_empty())
            {
                // What it says it has drawn is on the screen a frame later.
                tokio::time::sleep(ASK_EVERY).await;
                break;
            }
        }
        system::uncover(&window);
    });
}

async fn ask(window: &WebviewWindow, question: &str) -> String {
    let (tell, told) = tokio::sync::oneshot::channel();
    let tell = std::sync::Mutex::new(Some(tell));
    let asked = window.eval_with_callback(question, move |answer| {
        if let Some(tell) = tell.lock().unwrap().take() {
            let _ = tell.send(serde_json::from_str::<String>(&answer).unwrap_or_default());
        }
    });
    match asked {
        Ok(()) => told.await.unwrap_or_default(),
        Err(_) => String::new(),
    }
}

/// Keeps what the window shows now, or deletes what was kept if it may not be.
pub async fn keep(shell: Arc<Shell>) {
    if !may_keep_any(&shell) {
        return;
    }
    let Some(window) = window::get(&shell) else {
        return;
    };
    let asked_at = *FORGOTTEN.lock().unwrap();
    let kept = tokio::time::timeout(PATIENCE, async {
        let before = ask(&window, MAY_KEEP).await;
        if before.is_empty() {
            return None;
        }
        let picture = system::take(&window).await?;
        allowed(&before, &ask(&window, MAY_KEEP).await).then_some(picture)
    })
    .await
    .ok()
    .flatten();
    if !kept.is_some_and(|picture| write_unless_forgotten(&shell.data_dir, &picture, asked_at)) {
        forget(&shell.data_dir);
    }
}

/// The process is ending with no time to ask the page. Its address is enough to
/// know that somebody signed out.
pub fn forget_if_left(shell: &Shell) {
    let at = window::get(shell).and_then(|window| window.url().ok());
    if !at.is_some_and(|url| url.path().starts_with("/console")) {
        forget(&shell.data_dir);
    }
}

#[cfg(target_os = "macos")]
#[path = "picture/mac.rs"]
mod system;

#[cfg(not(target_os = "macos"))]
mod system {
    use super::{Picture, WebviewWindow};

    pub fn cover(_: &WebviewWindow, _: Picture) -> bool {
        false
    }
    pub fn uncover(_: &WebviewWindow) {}
    pub fn leave_out_of_backups(_: &std::path::Path) -> bool {
        true
    }
    pub async fn take(_: &WebviewWindow) -> Option<Picture> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let folder =
            std::env::temp_dir().join(format!("context-look-{name}-{}", std::process::id()));
        fs::create_dir_all(super::folder(&folder)).unwrap();
        folder
    }

    fn picture() -> Picture {
        Picture {
            width: 1040.0,
            height: 760.0,
            dark: true,
            jpeg: b"\xff\xd8\nnot a line\n\xff\xd9".to_vec(),
        }
    }

    #[test]
    fn a_picture_comes_back_whole_and_only_this_account_can_read_it() {
        let folder = folder("whole");
        write(&folder, &picture()).unwrap();
        write(&folder, &picture()).unwrap();
        assert_eq!(read(&folder), Some(picture()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(file(&folder)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        forget(&folder);
        assert_eq!(read(&folder), None);
        assert_eq!(fs::read_dir(super::folder(&folder)).unwrap().count(), 0);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_launch_reads_it_once() {
        let folder = folder("once");
        write(&folder, &picture()).unwrap();
        assert_eq!(take_once(&folder), Some(picture()));
        assert_eq!(take_once(&folder), None);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn one_half_written_is_forgotten_too() {
        let folder = folder("half");
        fs::write(half(&folder), "x").unwrap();
        forget(&folder);
        assert_eq!(fs::read_dir(super::folder(&folder)).unwrap().count(), 0);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn signing_out_while_it_is_taken_leaves_nothing() {
        let folder = folder("race");
        let asked_at = *FORGOTTEN.lock().unwrap();
        forget(&folder);
        assert!(!write_unless_forgotten(&folder, &picture(), asked_at));
        assert_eq!(read(&folder), None);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_file_that_is_not_one_is_no_picture() {
        let folder = folder("bad");
        for bad in [
            "",
            "{}",
            "{}\nx",
            "{\"width\":0,\"height\":1,\"dark\":true}\nx",
            "x\ny",
        ] {
            fs::write(file(&folder), bad).unwrap();
            assert_eq!(read(&folder), None, "{bad}");
        }
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_page_that_changed_while_it_was_pictured_is_not_kept() {
        assert!(allowed("3", "3"));
        assert!(!allowed("3", "4"), "it was something else in between");
        assert!(!allowed("3", ""));
        assert!(!allowed("", ""));
    }
}
