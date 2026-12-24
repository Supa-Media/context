//! One pass: read what has not been sent, send it, and move the cursor past
//! exactly what the gateway kept.
//!
//! The texts, in this order:
//!
//! 1. The first look takes the highest ROWID as both ends of the cursor.
//! 2. Chats and names, when either changed, so a conversation has its name
//!    before its first message lands.
//! 3. New texts, forward. Somebody is about to ask about the last minute, so
//!    ten years of history never sit in front of it.
//! 4. Edits and unsends.
//! 5. History, backward, a few pages a pass.
//!
//! Then the files, each switched-on kind a walk of its own in the same two
//! directions, within one budget of bytes.
//!
//! The first upload that is not kept ends the pass there, with the cursor saved
//! up to it.

use std::collections::BTreeSet;
use std::io;
use std::sync::Arc;

use crate::apple_time::{apple_ns, unix_ms};
use crate::contract::{extension, is_video, MAX_FILE_BYTES};
use crate::cursor::Cursor;
use crate::gateway::{Problem, Uplink};
use crate::library::{FileRead, Source, Unreadable};
use crate::queries::{Columns, Window};
use crate::records::{self, file_id, Record};
use crate::rows::{AttachmentRow, FileRow};
use crate::text::{digest_id, js_trim, sha256_hex};

/// How much one pass does.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// `message` ROWIDs in a page.
    pub page: i64,
    pub forward_pages: usize,
    pub history_pages: usize,
    /// Edited and unsent rows.
    pub changes: i64,
    /// `attachment` ROWIDs in a page.
    pub file_page: i64,
    pub file_bytes: u64,
    /// How long a new file that is still downloading is waited for.
    pub file_wait_ms: i64,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            page: 1000,
            forward_pages: 5,
            history_pages: 3,
            changes: 1000,
            file_page: 200,
            file_bytes: 100 * 1024 * 1024,
            file_wait_ms: 30 * 60_000,
        }
    }
}

/// The two switches of "What's copied".
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Pictures and documents: everything that is not a video.
    Pictures,
    Videos,
}

/// Why a pass ended early.
#[derive(Debug, PartialEq, Eq)]
pub enum Stop {
    Problem(Problem),
    /// The backup was switched off or changed: end quietly.
    Unwanted,
}

impl From<Problem> for Stop {
    fn from(problem: Problem) -> Self {
        Self::Problem(problem)
    }
}

impl From<Unreadable> for Stop {
    fn from(_: Unreadable) -> Self {
        Self::Problem(Problem::Unreadable)
    }
}

impl From<io::Error> for Stop {
    fn from(_: io::Error) -> Self {
        Self::Problem(Problem::Unreadable)
    }
}

pub struct Pass<'a, S, U> {
    pub source: Arc<S>,
    pub uplink: &'a U,
    pub columns: Columns,
    pub limits: Limits,
    pub now_ms: i64,
    /// Asked between steps.
    pub wanted: &'a (dyn Fn() -> bool + Sync),
    /// Keeps the cursor, after every step that moved it.
    pub save: &'a (dyn Fn(&Cursor) -> io::Result<()> + Sync),
    pub cursor: Cursor,
    /// Records and files the gateway kept.
    pub sent: usize,
    /// Bytes of files this pass may still send.
    pub budget: u64,
}

/// How far a page of files got.
enum PageEnd {
    Whole,
    /// A new file is still downloading: look again next pass.
    Waiting,
    BudgetSpent,
    Failed(Problem),
}

impl<S: Source, U: Uplink> Pass<'_, S, U> {
    /// Texts, names and changes. True when another pass should run soon.
    pub async fn texts(&mut self, max: i64) -> Result<bool, Stop> {
        self.check()?;
        if self.cursor.oldest.is_none() {
            self.cursor.newest = max;
            self.cursor.oldest = Some(max + 1);
            self.cursor.changes_after_ns = apple_ns(self.now_ms);
            self.save()?;
        }
        self.chats_and_names().await?;

        for _ in 0..self.limits.forward_pages {
            if self.cursor.newest >= max {
                break;
            }
            let after = self.cursor.newest;
            let through = max.min(after + self.limits.page);
            self.page(Window::Range { after, through }).await?;
            self.cursor.newest = through;
            self.save()?;
        }

        let changes_waiting = self.columns.tell_changes() && self.changes().await?;

        for _ in 0..self.limits.history_pages {
            let Some(oldest) = self.cursor.oldest.filter(|oldest| *oldest > 1) else {
                break;
            };
            let through = oldest - 1;
            let after = (through - self.limits.page).max(0);
            self.page(Window::Range { after, through }).await?;
            self.cursor.oldest = Some(after + 1);
            self.save()?;
        }
        Ok(self.cursor.newest < max || changes_waiting || !self.cursor.history_done())
    }

    async fn chats_and_names(&mut self) -> Result<(), Stop> {
        let (rows, members) = self.read(|source| source.chats()).await?;
        self.check()?;
        let chats = records::chats(rows, &members);
        let digest = digest_of(&chats);
        if digest != self.cursor.chats_digest {
            self.send(&chats).await?;
            self.cursor.chats_digest = digest;
            self.save()?;
        }
        let contacts = self.read(|source| Ok(source.contacts())).await?;
        self.check()?;
        let handles: BTreeSet<&str> = chats
            .iter()
            .flat_map(Record::members)
            .map(String::as_str)
            .collect();
        let people = crate::contacts::people(&handles, &contacts);
        let digest = digest_of(&people);
        if digest != self.cursor.people_digest {
            self.send(&people).await?;
            self.cursor.people_digest = digest;
            self.save()?;
        }
        Ok(())
    }

    /// Read one range and send it.
    async fn page(&mut self, window: Window) -> Result<(), Stop> {
        self.check()?;
        let columns = self.columns;
        let (rows, files) = self
            .read(move |source| source.messages(window, columns))
            .await?;
        self.send(&records::messages(rows, &files)).await
    }

    /// Edits and unsends since the last ones sent. True when there may be more.
    async fn changes(&mut self) -> Result<bool, Stop> {
        self.check()?;
        let columns = self.columns;
        let window = Window::Changed {
            after_ns: self.cursor.changes_after_ns,
            limit: self.limits.changes,
        };
        let (rows, files) = self
            .read(move |source| source.messages(window, columns))
            .await?;
        let Some(latest) = rows
            .iter()
            .map(|row| row.edited_ns.max(row.retracted_ns).unwrap_or(0))
            .max()
        else {
            return Ok(false);
        };
        let waiting = rows.len() as i64 >= self.limits.changes;
        self.send(&records::messages(rows, &files)).await?;
        self.cursor.changes_after_ns = latest.max(self.cursor.changes_after_ns);
        self.save()?;
        Ok(waiting)
    }

    /// One kind of file. True when another pass should run soon.
    pub async fn files(&mut self, kind: Kind) -> Result<bool, Stop> {
        let max = self.read(|source| source.max_attachment_id()).await?;
        self.check()?;
        if self.walk(kind).1.is_none() {
            *self.walk(kind).0 = max;
            *self.walk(kind).1 = Some(max + 1);
            self.save()?;
        }

        let mut waiting = false;
        while !waiting && *self.walk(kind).0 < max {
            self.check()?;
            let after = *self.walk(kind).0;
            let through = max.min(after + self.limits.file_page);
            let rows = self.file_rows(after, through).await?;
            let mut reached = after;
            let end = self.copy(rows, kind, true, &mut reached).await?;
            *self.walk(kind).0 = if matches!(end, PageEnd::Whole) {
                through
            } else {
                reached
            };
            self.save()?;
            match end {
                PageEnd::Whole => {}
                PageEnd::Waiting => waiting = true,
                PageEnd::BudgetSpent => return Ok(true),
                PageEnd::Failed(problem) => return Err(problem.into()),
            }
        }

        while let Some(oldest) = self.walk(kind).1.filter(|oldest| *oldest > 1) {
            self.check()?;
            let through = oldest - 1;
            let after = (through - self.limits.file_page).max(0);
            let mut rows = self.file_rows(after, through).await?;
            rows.reverse();
            let mut reached = oldest;
            let end = self.copy(rows, kind, false, &mut reached).await?;
            *self.walk(kind).1 = Some(if matches!(end, PageEnd::Whole) {
                after + 1
            } else {
                reached
            });
            self.save()?;
            match end {
                PageEnd::Whole | PageEnd::Waiting => {}
                PageEnd::BudgetSpent => return Ok(true),
                PageEnd::Failed(problem) => return Err(problem.into()),
            }
        }
        Ok(false)
    }

    /// The newest and oldest positions of one kind's walk.
    fn walk(&mut self, kind: Kind) -> (&mut i64, &mut Option<i64>) {
        match kind {
            Kind::Pictures => (&mut self.cursor.files_newest, &mut self.cursor.files_oldest),
            Kind::Videos => (
                &mut self.cursor.videos_newest,
                &mut self.cursor.videos_oldest,
            ),
        }
    }

    async fn file_rows(&self, after: i64, through: i64) -> Result<Vec<FileRow>, Stop> {
        let columns = self.columns;
        self.read(move |source| source.files(after, through, columns))
            .await
    }

    /// Send the files of one page in order, moving `reached` past each one done with.
    async fn copy(
        &mut self,
        rows: Vec<FileRow>,
        kind: Kind,
        new: bool,
        reached: &mut i64,
    ) -> Result<PageEnd, Stop> {
        for row in rows {
            let FileRow {
                row_id,
                sent_ns,
                file,
            } = row;
            let named = (
                file.message.as_deref().filter(|guid| !guid.is_empty()),
                file_id(file.guid.as_deref()),
            );
            if let ((Some(message), Some(id)), true) = (named, is_wanted(&file, kind)) {
                if self.budget == 0 {
                    return Ok(PageEnd::BudgetSpent);
                }
                let folder = digest_id(message);
                let path = file.filename;
                match self
                    .read(move |source| Ok(source.read_file(path.as_deref())))
                    .await?
                {
                    FileRead::Missing if new && self.is_young(sent_ns) => {
                        return Ok(PageEnd::Waiting)
                    }
                    // Often only in iCloud, and this app never asks for it.
                    FileRead::Missing | FileRead::TooLarge => {}
                    FileRead::Bytes(bytes) => {
                        let size = bytes.len();
                        match self.uplink.file(&folder, &id, bytes).await {
                            Ok(()) => {
                                self.sent += 1;
                                self.budget = self.budget.saturating_sub(size as u64);
                                self.cursor.files_bytes += size as i64;
                            }
                            // One the gateway will not keep is passed over, never retried for ever.
                            Err(Problem::Refused) => {}
                            Err(problem) => return Ok(PageEnd::Failed(problem)),
                        }
                    }
                }
            }
            *reached = row_id;
        }
        Ok(PageEnd::Whole)
    }

    fn is_young(&self, sent_ns: Option<i64>) -> bool {
        sent_ns
            .and_then(unix_ms)
            .is_some_and(|sent| self.now_ms - sent < self.limits.file_wait_ms)
    }

    async fn send(&mut self, records: &[Record]) -> Result<(), Stop> {
        if !records.is_empty() {
            self.uplink.records(records).await?;
            self.sent += records.len();
        }
        Ok(())
    }

    fn save(&self) -> Result<(), Stop> {
        Ok((self.save)(&self.cursor)?)
    }

    fn check(&self) -> Result<(), Stop> {
        if (self.wanted)() {
            Ok(())
        } else {
            Err(Stop::Unwanted)
        }
    }

    async fn read<T: Send + 'static>(
        &self,
        read: impl FnOnce(&S) -> Result<T, Unreadable> + Send + 'static,
    ) -> Result<T, Stop> {
        Ok(off_thread(&self.source, read).await?)
    }
}

/// Run a read where blocking is allowed.
pub async fn off_thread<S: Send + Sync + 'static, T: Send + 'static>(
    source: &Arc<S>,
    read: impl FnOnce(&S) -> Result<T, Unreadable> + Send + 'static,
) -> Result<T, Unreadable> {
    let source = Arc::clone(source);
    tokio::task::spawn_blocking(move || read(&source))
        .await
        .unwrap_or(Err(Unreadable))
}

/// Digests what was last sent, so it is sent again only when it changes.
fn digest_of(records: &[Record]) -> Option<String> {
    serde_json::to_vec(records)
        .ok()
        .map(|json| sha256_hex(&json))
}

/// Whether this walk copies the file, from what the database says about it.
fn is_wanted(file: &AttachmentRow, kind: Kind) -> bool {
    let name = js_trim(
        file.transfer_name
            .as_deref()
            .or(file.filename.as_deref())
            .unwrap_or_default(),
    );
    // Link previews Messages keeps as files: nothing anybody sent.
    if extension(name).as_deref() == Some("pluginpayloadattachment") {
        return false;
    }
    let too_large = file
        .total_bytes
        .is_some_and(|bytes| bytes > MAX_FILE_BYTES as i64);
    !too_large && is_video(file.mime_type.as_deref(), name) == (kind == Kind::Videos)
}

#[cfg(test)]
#[path = "pass_tests.rs"]
mod tests;
