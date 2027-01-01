//! What somebody other than the owner may do with the files here.
use super::{place, Rules, Seen, TEAM};
use crate::{
    files::{self, Into as Place},
    Engine, Error, Result,
};
use rusqlite::{Connection, TransactionBehavior};
use serde::Deserialize;
use serde_json::Value;

/// The same person's word on files. Their bytes are beside the database, so these are not one transaction with it.
#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum AskedFile {
    FileRead {
        id: Option<String>,
        attachment: Option<String>,
        #[serde(default)]
        at: u64,
    },
    FilePiece {
        hash: String,
        size: u64,
        at: u64,
        data: String,
    },
    FileKeep {
        hash: String,
        size: u64,
        parent: Option<String>,
        name: Option<String>,
        id: Option<String>,
        expected: Option<i64>,
        attachment: Option<String>,
    },
}

impl Engine {
    pub(super) fn file_for(&mut self, rules: &Rules, asked: AskedFile) -> Result<Value> {
        if self.still && !matches!(asked, AskedFile::FileRead { .. }) {
            return Err(Error::Conflict("this workspace is moving".into()));
        }
        match asked {
            AskedFile::FileRead { id, attachment, at } => {
                let seen = Seen::new(&self.db, rules)?;
                let found = match (id, attachment) {
                    (Some(id), None) => {
                        seen.open(&id)?;
                        files::current(&self.db, &id)?
                    }
                    // It has no setting of its own: it opens for whoever may read a note that names it.
                    (None, Some(name)) => {
                        let found = files::attachment(&self.db, &name)?;
                        if !seen.names(&self.db, &name)? {
                            return Err(Error::NotFound);
                        }
                        found
                    }
                    _ => return Err(Error::Invalid("name one file".into())),
                };
                self.file_slice(&found, at)
            }
            AskedFile::FilePiece {
                hash,
                size,
                at,
                data,
            } => {
                Seen::new(&self.db, rules)?.edits_somewhere()?;
                self.arrivals(&rules.who)?.take(&hash, size, at, &data)
            }
            AskedFile::FileKeep {
                hash,
                size,
                parent,
                name,
                id,
                expected,
                attachment,
            } => {
                let into = match (name, id, expected, attachment) {
                    (Some(name), None, None, None) => Place::New { parent, name },
                    (None, Some(id), Some(expected), None) if parent.is_none() => {
                        Place::Over { id, expected }
                    }
                    (None, None, None, Some(name)) if parent.is_none() => Place::Attachment(name),
                    _ => return Err(Error::Invalid("say where one file goes".into())),
                };
                let mut private = true;
                let mut goes = |db: &Connection| -> Result<()> {
                    let seen = Seen::new(db, rules)?;
                    match &into {
                        Place::New { parent, .. } => {
                            let up = parent.as_ref().ok_or(Error::Forbidden)?;
                            private = seen.makes_in(up)? != TEAM;
                        }
                        Place::Over { id, .. } => {
                            seen.editable(id)?;
                        }
                        Place::Attachment(name) => {
                            seen.edits_somewhere()?;
                            // Names come from the bytes. Other bytes under one would change somebody's note.
                            match files::attachment(db, name) {
                                Ok((held, _)) if held != hash => {
                                    return Err(Error::Conflict("the name is taken".into()))
                                }
                                Ok(_) | Err(Error::NotFound) => {}
                                Err(e) => return Err(e),
                            }
                        }
                    }
                    Ok(())
                };
                goes(&self.db)?;
                // Only what this door was sent: bytes that are here for somebody else are never said to be.
                self.keep_arrived(&rules.who, &hash, size)?;
                let tx = self
                    .db
                    .transaction_with_behavior(TransactionBehavior::Immediate)?;
                goes(&tx)?;
                let kept = files::put(&tx, &hash, size, into, private)?;
                let answer = match kept["id"].as_str() {
                    Some(id) => {
                        if kept["version"] == 1 {
                            place(&tx, id, false)?;
                        }
                        Seen::new(&tx, rules)?.node(id)?
                    }
                    None => kept,
                };
                tx.commit()?;
                Ok(answer)
            }
        }
    }
}
