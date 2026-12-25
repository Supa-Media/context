//! What a run may write. Nothing in rootless podman holds a folder to a size,
//! so the runner looks: a server short of disk takes no new run, and a run
//! whose files grow past its share is ended before it stops every other.
//!
//! It is a look every few seconds, not a wall: a run can pass its share for a
//! moment, and the room kept free is there for that moment.

use super::{end_box, Size};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::task::JoinHandle;

const GB: u64 = 1 << 30;
/// Free disk under which no new run starts, or a tenth of the disk where that is less.
const KEPT_FREE: u64 = 40 * GB;
/// When the disk runs short, a run with less than this is not what fills it.
const SMALL: u64 = 2 * GB;
const LOOK: Duration = Duration::from_secs(5);
/// Every so many looks a run's files are counted, short of disk or not.
pub const COUNT_EVERY: u32 = 12;

/// The share of a run: two repositories with what they install, and a build.
pub fn share(size: Size) -> u64 {
    match size {
        Size::Quick => 10 * GB,
        Size::Long => 60 * GB,
    }
}

/// How short the disk is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Left {
    Enough,
    /// No new run starts.
    Low,
    /// What fills it is ended.
    Short,
    /// Every run is ended, for one of them fills it in a way that can't be seen.
    Gone,
}

fn left(free: u64, total: u64) -> Left {
    let kept = KEPT_FREE.min(total / 10);
    match free {
        _ if free >= kept => Left::Enough,
        _ if free >= kept / 2 => Left::Low,
        _ if free >= kept / 8 => Left::Short,
        _ => Left::Gone,
    }
}

/// How short the disk `folder` is on is, by its bytes or its files, whichever is worse. One that can't be asked is low.
pub fn of(folder: &Path) -> Left {
    use std::os::unix::ffi::OsStrExt;
    let Ok(name) = std::ffi::CString::new(folder.as_os_str().as_bytes()) else {
        return Left::Low;
    };
    // SAFETY: `name` ends in a zero and `disk` is written whole by a call that says so.
    let disk = unsafe {
        let mut disk = std::mem::zeroed::<libc::statvfs>();
        if libc::statvfs(name.as_ptr(), &mut disk) != 0 {
            return Left::Low;
        }
        disk
    };
    let block = disk.f_frsize as u64;
    let bytes = left(
        disk.f_bavail as u64 * block,
        (disk.f_blocks as u64).saturating_mul(block),
    );
    // A disk that makes room for files as it goes counts none.
    let files = match disk.f_files as u64 {
        0 => Left::Enough,
        all if (disk.f_favail as u64) < all / 100 => Left::Short,
        all if (disk.f_favail as u64) < all / 20 => Left::Low,
        _ => Left::Enough,
    };
    bytes.max(files)
}

/// What the files under `folder` take, counted no further than `enough`, and whether part of it can't be looked into.
/// Links are not followed.
fn used(folder: &Path, enough: u64) -> (u64, bool) {
    use std::os::unix::fs::MetadataExt;
    let (mut bytes, mut hidden) = (0, false);
    let mut folders = vec![folder.to_path_buf()];
    while let Some(next) = folders.pop() {
        let entries = match std::fs::read_dir(&next) {
            Ok(entries) => entries,
            // Deleted meanwhile, or closed by the run.
            Err(e) => {
                hidden |= e.kind() != std::io::ErrorKind::NotFound;
                continue;
            }
        };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            bytes += meta.blocks() * 512;
            if meta.is_dir() {
                folders.push(entry.path());
            }
            if bytes > enough {
                return (bytes, hidden);
            }
        }
    }
    (bytes, hidden)
}

/// Whether a run with these files is ended.
fn too_much((bytes, hidden): (u64, bool), share: u64, left: Left) -> bool {
    bytes > share || left == Left::Gone || (left == Left::Short && (bytes > SMALL || hidden))
}

/// Looks at one box's folder until it is dropped, and ends the box when its run writes too much.
pub struct Watch {
    task: JoinHandle<()>,
    over: Arc<AtomicBool>,
}

impl Watch {
    pub fn start(name: String, folder: PathBuf, share: u64, every: u32) -> Watch {
        let over = Arc::new(AtomicBool::new(false));
        let said = over.clone();
        let task = tokio::spawn(async move {
            let mut look = 0u32;
            loop {
                tokio::time::sleep(LOOK).await;
                look = look.wrapping_add(1);
                let folder = folder.clone();
                let ends = tokio::task::spawn_blocking(move || {
                    let left = of(&folder);
                    let count = left >= Left::Short || look.is_multiple_of(every);
                    count && too_much(used(&folder, share), share, left)
                });
                if ends.await.unwrap_or(false) {
                    said.store(true, Ordering::Release);
                    end_box(&name).await;
                }
            }
        });
        Watch { task, over }
    }

    /// Whether it ended the box.
    pub fn over(&self) -> bool {
        self.over.load(Ordering::Acquire)
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.task.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_disk_is_low_before_it_is_short() {
        let disk = 900 * GB;
        assert_eq!(left(41 * GB, disk), Left::Enough);
        assert_eq!(left(39 * GB, disk), Left::Low);
        assert_eq!(left(19 * GB, disk), Left::Short);
        assert_eq!(left(4 * GB, disk), Left::Gone);
        // A small server keeps a tenth.
        assert_eq!(left(9 * GB, 80 * GB), Left::Enough);
        assert_eq!(left(7 * GB, 80 * GB), Left::Low);
        assert_eq!(of(Path::new("/no/such/folder")), Left::Low);
    }

    // Threat: "one run fills the server's disk and stops them all".
    #[test]
    fn a_run_ends_for_its_own_files_and_not_for_anothers() {
        let share = share(Size::Quick);
        for left in [Left::Enough, Left::Low] {
            assert!(!too_much((share, true), share, left));
            assert!(too_much((share + 1, false), share, left));
        }
        assert!(!too_much((SMALL, false), share, Left::Short));
        assert!(too_much((SMALL + 1, false), share, Left::Short));
        // Closing its folders does not hide them when it matters.
        assert!(too_much((0, true), share, Left::Short));
        assert!(too_much((0, false), share, Left::Gone));
    }

    #[test]
    fn its_files_are_counted_as_the_disk_has_them_and_links_are_not_followed() {
        let d = tempfile::tempdir().unwrap();
        let (one, other) = (d.path().join("one"), d.path().join("other"));
        std::fs::create_dir_all(one.join("a/b")).unwrap();
        std::fs::create_dir(&other).unwrap();
        std::fs::write(one.join("a/b/file"), vec![1u8; 3 << 20]).unwrap();
        std::fs::write(other.join("file"), vec![1u8; 30 << 20]).unwrap();
        std::os::unix::fs::symlink(&other, one.join("link")).unwrap();
        // A file with nothing in it takes nothing, however long it says it is.
        let empty = std::fs::File::create(one.join("empty")).unwrap();
        empty.set_len(1 << 40).unwrap();
        let (bytes, hidden) = used(&one, u64::MAX);
        assert!((3 << 20..4 << 20).contains(&bytes), "{bytes}");
        assert!(!hidden);
        assert!(used(&one, 1 << 20).0 > 1 << 20);
        assert_eq!(used(&d.path().join("gone"), 1), (0, false));
    }
}
