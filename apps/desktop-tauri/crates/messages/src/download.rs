//! Download messages: the backup read back from the bucket into a new folder,
//! as it is kept: the log's objects under `log/` and the files under
//! `files/<folder>/<id>`.
//!
//! It reads the bucket, not this Mac's Messages, so every Mac gets the same
//! copy. Nothing is written until the log has been read to its end.

use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::io::{Error, ErrorKind, Result as IoResult};
use std::path::{Path, PathBuf};

use crate::contract::{is_file_id, BACKUP_PREFIX, BACKUP_VERSION, MAX_FILES, MAX_ID};
use crate::gateway::{Problem, Session, Tokens};
use crate::text::{digest_id, js_prefix, js_trim};

/// Fifty objects each: far past anybody's history.
const MOST_PAGES: usize = 2000;

/// Counts only. The console is never told where the folder is.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Downloaded {
    pub conversations: usize,
    /// The log's objects. The console's name for them.
    pub transcripts: usize,
    pub pictures: usize,
    /// Files the bucket does not hold: never copied, or taken back.
    pub not_copied: usize,
    /// For the app to show in Finder. `None` when there was nothing to write.
    #[serde(skip)]
    pub folder: Option<PathBuf>,
}

pub async fn download<T: Tokens>(
    session: &Session<'_, T>,
    downloads: &Path,
    day: &str,
) -> Result<Downloaded, Problem> {
    let mut objects = Vec::new();
    let mut kept = Kept::default();
    let mut after: Option<String> = None;
    for page in 0.. {
        if page >= MOST_PAGES {
            return Err(Problem::TooLong);
        }
        let (read, next) = session.log_page(after.as_deref()).await?;
        for object in read {
            // A key that is not a log object's is not copied, wherever it says it goes.
            let Some(path) = copy_path(&object.key) else {
                continue;
            };
            object.text.lines().for_each(|line| kept.fold(line));
            objects.push((path, object.text));
        }
        if next.is_none() {
            break;
        }
        // A page that does not move would be read for ever.
        if next == after {
            return Err(Problem::Unavailable);
        }
        after = next;
    }

    let mut folder = Folder {
        parent: downloads.to_owned(),
        day: day.to_owned(),
        made: None,
    };
    let (mut pictures, mut not_copied) = (0, 0);
    for (message, id) in kept.files() {
        match session.kept_file(&message, &id).await? {
            Some(bytes) => {
                folder = folder.write(format!("files/{message}/{id}"), bytes).await?;
                pictures += 1;
            }
            None => not_copied += 1,
        }
    }
    let transcripts = objects.len();
    for (path, text) in objects {
        folder = folder.write(path, text.into_bytes()).await?;
    }
    Ok(Downloaded {
        conversations: kept.conversations(),
        transcripts,
        pictures,
        not_copied,
        folder: folder.made,
    })
}

/// `log/<group>/<name>` for a log object's key, made only of plain segments, so
/// it cannot lead out of the folder it is written in.
fn copy_path(key: &str) -> Option<String> {
    let path = key
        .strip_prefix(BACKUP_PREFIX)
        .filter(|path| path.starts_with("log/"))?;
    let plain = |part: &str| {
        !part.is_empty()
            && !part.starts_with('.')
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    };
    path.split('/').all(plain).then(|| path.to_owned())
}

/// The messages of the log, the later record of each winning.
#[derive(Default)]
struct Kept {
    messages: HashMap<String, KeptMessage>,
}

struct KeptMessage {
    chat: String,
    files: Vec<String>,
}

impl Kept {
    /// A line that is not a message counts for nothing; it is copied all the same.
    fn fold(&mut self, line: &str) {
        if let Some((id, message)) = serde_json::from_str(line)
            .ok()
            .as_ref()
            .and_then(kept_message)
        {
            self.messages.insert(id, message);
        }
    }

    fn conversations(&self) -> usize {
        self.messages
            .values()
            .map(|message| &message.chat)
            .collect::<HashSet<_>>()
            .len()
    }

    /// Each file a live message holds, with its message's folder.
    fn files(&self) -> BTreeSet<(String, String)> {
        let of = |(id, message): (&String, &KeptMessage)| {
            let folder = digest_id(id);
            message
                .files
                .iter()
                .map(|file| (folder.clone(), file.clone()))
                .collect::<Vec<_>>()
        };
        self.messages.iter().flat_map(of).collect()
    }
}

fn kept_message(record: &Value) -> Option<(String, KeptMessage)> {
    if record["v"] != BACKUP_VERSION || record["kind"] != "message" || !record["at"].is_string() {
        return None;
    }
    let files = match record["files"].as_array() {
        Some(files) if record["unsent"] != true => {
            files.iter().take(MAX_FILES).filter_map(kept_file).collect()
        }
        _ => Vec::new(),
    };
    Some((
        one_line(&record["id"])?,
        KeptMessage {
            chat: one_line(&record["chat"])?,
            files,
        },
    ))
}

fn kept_file(file: &Value) -> Option<String> {
    let id = file["id"].as_str().filter(|id| is_file_id(id))?;
    // The contract keeps no file that has neither a name nor a type.
    one_line(&file["name"]).or_else(|| one_line(&file["type"]))?;
    Some(id.to_owned())
}

/// An id as the contract cleans it: no invisible characters, on one line, at most `MAX_ID`.
fn one_line(value: &Value) -> Option<String> {
    let shown = value.as_str()?.replace(is_invisible, "");
    let mut line = String::with_capacity(shown.len());
    let mut in_gap = false;
    for c in shown.chars() {
        let gap = matches!(c, '\t' | '\n');
        if !gap {
            line.push(c);
        } else if !in_gap {
            line.push(' ');
        }
        in_gap = gap;
    }
    let line = js_prefix(js_trim(&line), MAX_ID);
    (!line.is_empty()).then(|| line.to_owned())
}

fn is_invisible(c: char) -> bool {
    matches!(c, '\0'..='\u{8}' | '\u{b}'..='\u{1f}' | '\u{7f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

/// The folder a download goes in: made at the first write, so one that fails
/// before then leaves nothing behind.
struct Folder {
    parent: PathBuf,
    day: String,
    made: Option<PathBuf>,
}

impl Folder {
    /// Writes one file, `path` being plain segments, and hands the folder back.
    async fn write(mut self, path: String, bytes: Vec<u8>) -> Result<Self, Problem> {
        let written = tokio::task::spawn_blocking(move || {
            let root = match &self.made {
                Some(made) => made.clone(),
                None => self
                    .made
                    .insert(fresh_folder(
                        &self.parent,
                        &format!("Messages backup {}", self.day),
                    )?)
                    .clone(),
            };
            let target = root.join(path);
            std::fs::create_dir_all(target.parent().unwrap_or(&root))?;
            std::fs::write(target, bytes)?;
            IoResult::Ok(self)
        });
        written
            .await
            .ok()
            .and_then(IoResult::ok)
            .ok_or(Problem::WriteFailed)
    }
}

/// A folder nobody has made yet: `<name>`, then `<name> 2`, and so on.
fn fresh_folder(parent: &Path, name: &str) -> IoResult<PathBuf> {
    std::fs::create_dir_all(parent)?;
    for nth in 1..1000 {
        let folder = parent.join(if nth == 1 {
            name.to_owned()
        } else {
            format!("{name} {nth}")
        });
        match std::fs::create_dir(&folder) {
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
            made => return made.map(|()| folder),
        }
    }
    Err(Error::from(ErrorKind::AlreadyExists))
}

#[cfg(test)]
#[path = "download_tests.rs"]
mod tests;
