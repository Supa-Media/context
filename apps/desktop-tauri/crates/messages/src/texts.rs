//! The three things an assistant may ask of this person's texts.

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use rusqlite::OptionalExtension;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::apple_time::{apple_iso, apple_ns};
use crate::contacts::{digits, Names};
use crate::library::{integer, ChatDb, Library, Permission, Unreadable};
use crate::queries;
use crate::records::{words, Chat, Reader, Record};
use crate::search::Wanted;

pub const OPS: [&str; 3] = ["texts.search", "texts.list", "texts.read"];

/// The most texts, or conversations, in one answer.
const MOST: usize = 50;
/// How long a search looks before it says how far back it got.
const PATIENCE: Duration = Duration::from_secs(8);

/// Why there is no answer: a code, and nothing about what was asked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    /// Not one of [`OPS`].
    NotSupported,
    /// Arguments this version does not take.
    BadArgs,
    /// This app has no Full Disk Access.
    NoPermission,
    /// Messages has never been used on this Mac.
    NoMessages,
    Unreadable,
}

impl Refused {
    pub fn code(self) -> &'static str {
        match self {
            Self::NotSupported => "not_supported",
            Self::BadArgs => "bad_args",
            Self::NoPermission => "no_permission",
            Self::NoMessages => "no_messages",
            Self::Unreadable => "unreadable",
        }
    }
}

impl From<Unreadable> for Refused {
    fn from(_: Unreadable) -> Self {
        Self::Unreadable
    }
}

impl From<rusqlite::Error> for Refused {
    fn from(_: rusqlite::Error) -> Self {
        Self::Unreadable
    }
}

/// Dates are Unix milliseconds: from `since`, up to and not including `before`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Search {
    /// Words to find, all of them.
    query: Option<String>,
    /// Who it was with: a name, a number, or a group's name.
    with: Option<String>,
    since: Option<i64>,
    before: Option<i64>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct List {
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    chat: String,
    since: Option<i64>,
    before: Option<i64>,
    limit: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Found<'a> {
    messages: Vec<Record>,
    /// The conversations those are in.
    chats: Vec<&'a Chat>,
    names: BTreeMap<&'a str, &'a str>,
    /// Set when the search ran out of time: nothing older than this was looked at.
    #[serde(skip_serializing_if = "Option::is_none")]
    searched_back_to: Option<String>,
}

#[derive(Serialize)]
struct Listed<'a> {
    chats: Vec<Active<'a>>,
    names: BTreeMap<&'a str, &'a str>,
}

#[derive(Serialize)]
struct Active<'a> {
    chat: &'a Chat,
    last: Option<String>,
}

#[derive(Serialize)]
struct Conversation<'a> {
    chat: Option<&'a Chat>,
    /// The newest within the dates, the oldest first.
    records: &'a [Record],
    names: BTreeMap<&'a str, &'a str>,
}

/// This person's texts, for one answer at a time.
#[derive(Clone, Debug)]
pub struct Texts {
    library: Library,
    patience: Duration,
}

impl Texts {
    pub fn new(library: Library) -> Self {
        Self {
            library,
            patience: PATIENCE,
        }
    }

    #[cfg(test)]
    pub(crate) fn with_patience(library: Library, patience: Duration) -> Self {
        Self { library, patience }
    }

    /// Answers one op. It reads the disk, so call it where blocking is fine.
    pub fn answer(&self, op: &str, args: Value) -> Result<Value, Refused> {
        match op {
            "texts.search" => self.search(parsed(args)?),
            "texts.list" => self.list(parsed(args)?),
            "texts.read" => self.read(parsed(args)?),
            _ => Err(Refused::NotSupported),
        }
    }

    fn open(&self) -> Result<ChatDb, Refused> {
        match self.library.permission() {
            Permission::Granted => Ok(self.library.open()?),
            Permission::Denied => Err(Refused::NoPermission),
            Permission::Unknown => Err(Refused::NoMessages),
        }
    }

    fn search(&self, args: Search) -> Result<Value, Refused> {
        let wanted = match args.query.as_deref() {
            Some(query) => Some(Wanted::new(query).ok_or(Refused::BadArgs)?),
            None => None,
        };
        let with = args.with.as_deref().map(str::trim);
        if with == Some("") || (wanted.is_none() && with.is_none() && args.since.is_none()) {
            return Err(Refused::BadArgs);
        }
        let open = self.open()?;
        let chats = open.chats()?;
        let names = self.library.names();
        let only: Option<Vec<i64>> = with.map(|with| {
            let who = Who::new(with);
            let theirs = chats.iter().filter(|chat| who.is_in(chat, &names));
            theirs.map(|chat| chat.row_id).collect()
        });

        let started = Instant::now();
        let limit = most(args.limit, 20);
        let mut found = Vec::new();
        let mut searched_back_to = None;
        let mut reader = Reader::new(&open)?;
        let mut words_of = open.db.prepare(&queries::words(open.columns))?;
        let mut chat_of = open.db.prepare(queries::CHAT_OF)?;
        let mut newest = open.db.prepare(&queries::newest_first(only.as_deref()))?;
        let mut rows = newest.query(bounds(args.since, args.before))?;
        while found.len() < limit {
            let Some(row) = rows.next()? else { break };
            let row_id: i64 = row.get(0)?;
            if started.elapsed() > self.patience {
                searched_back_to = integer(row, 1)?.and_then(apple_iso);
                break;
            }
            if let Some(wanted) = &wanted {
                let words = words_of
                    .query_row([row_id], |row| words(row, 0, 1))
                    .optional()?;
                if !words.is_some_and(|words| wanted.is_in(&words)) {
                    continue;
                }
            }
            let chat = match integer(row, 2)? {
                Some(chat) => Some(chat),
                // In no conversation: there is nowhere to say it was.
                None => chat_of
                    .query([row_id])?
                    .next()?
                    .map(|row| row.get(0))
                    .transpose()?,
            };
            let Some(chat) = chat.and_then(|chat| by_row(&chats, chat)) else {
                continue;
            };
            // A tapback quotes what it is on, and is not a text of its own.
            if let Some(record @ Record::Message(_)) = reader.read(row_id, &chat.id)? {
                found.push((chat, record));
            }
        }
        let mut within: Vec<&Chat> = Vec::new();
        for (chat, _) in &found {
            if !within.iter().any(|held| held.row_id == chat.row_id) {
                within.push(chat);
            }
        }
        let messages: Vec<Record> = found.into_iter().map(|(_, record)| record).collect();
        json(&Found {
            names: named(&names, &within),
            messages,
            chats: within,
            searched_back_to,
        })
    }

    fn list(&self, args: List) -> Result<Value, Refused> {
        let open = self.open()?;
        let chats = open.chats()?;
        let names = self.library.names();
        let mut latest = open.all(queries::latest(open.columns), [], |row| {
            Ok((row.get::<_, i64>(0)?, integer(row, 1)?))
        })?;
        latest.sort_by_key(|&(chat, at)| (std::cmp::Reverse(at), chat));
        let chats: Vec<Active> = latest
            .into_iter()
            .filter_map(|(chat, at)| {
                Some(Active {
                    chat: by_row(&chats, chat)?,
                    last: at.filter(|at| *at > 0).and_then(apple_iso),
                })
            })
            .take(most(args.limit, 30))
            .collect();
        let within: Vec<&Chat> = chats.iter().map(|active| active.chat).collect();
        json(&Listed {
            names: named(&names, &within),
            chats,
        })
    }

    fn read(&self, args: Read) -> Result<Value, Refused> {
        let open = self.open()?;
        let chats = open.chats()?;
        let names = self.library.names();
        let chat = chats.iter().find(|chat| chat.id == args.chat);
        let mut records = Vec::new();
        if let Some(chat) = chat {
            let limit = most(args.limit, MOST);
            let mut reader = Reader::new(&open)?;
            let mut newest = open
                .db
                .prepare(&queries::newest_first(Some(&[chat.row_id])))?;
            let mut rows = newest.query(bounds(args.since, args.before))?;
            while records.len() < limit {
                let Some(row) = rows.next()? else { break };
                records.extend(reader.read(row.get(0)?, &chat.id)?);
            }
            records.reverse();
        }
        let mut names_here = named(&names, chat.as_slice());
        // Someone who has left the group still wrote what they wrote.
        for from in records.iter().filter_map(Record::from) {
            if let Some(name) = names.get(from) {
                names_here.insert(from, name);
            }
        }
        json(&Conversation {
            names: names_here,
            chat,
            records: &records,
        })
    }
}

fn parsed<T: DeserializeOwned>(args: Value) -> Result<T, Refused> {
    serde_json::from_value(args).map_err(|_| Refused::BadArgs)
}

fn json(answer: &impl Serialize) -> Result<Value, Refused> {
    serde_json::to_value(answer).map_err(|_| Refused::Unreadable)
}

fn most(asked: Option<usize>, usual: usize) -> usize {
    asked.unwrap_or(usual).clamp(1, MOST)
}

/// Apple nanoseconds. A row with no date is a draft, or nothing.
fn bounds(since: Option<i64>, before: Option<i64>) -> [i64; 2] {
    [
        since.map_or(1, |since| apple_ns(since).max(1)),
        before.map_or(i64::MAX, apple_ns),
    ]
}

/// `chats` is in row order, as [`ChatDb::chats`] gives it.
fn by_row(chats: &[Chat], row_id: i64) -> Option<&Chat> {
    let at = chats
        .binary_search_by_key(&row_id, |chat| chat.row_id)
        .ok()?;
    Some(&chats[at])
}

fn named<'a>(names: &'a Names, chats: &[&'a Chat]) -> BTreeMap<&'a str, &'a str> {
    let members = chats.iter().flat_map(|chat| &chat.members);
    members
        .filter_map(|member| Some((member.as_str(), names.get(member)?)))
        .collect()
}

/// Who a conversation is with, as somebody would say it.
struct Who {
    words: Option<Wanted>,
    lower: String,
    /// The digits, when it is a number or a part of one.
    number: Option<String>,
}

impl Who {
    fn new(who: &str) -> Self {
        let number = digits(who);
        let only_number = who
            .chars()
            .all(|c| c.is_ascii_digit() || " +-().".contains(c));
        Self {
            words: Wanted::new(who),
            lower: who.to_lowercase(),
            number: (only_number && number.len() >= 3).then_some(number),
        }
    }

    fn is_in(&self, chat: &Chat, names: &Names) -> bool {
        let named = |name: &str| self.words.as_ref().is_some_and(|words| words.is_in(name));
        chat.name.as_deref().is_some_and(named)
            || chat.members.iter().any(|member| {
                names.get(member).is_some_and(named)
                    || match &self.number {
                        Some(number) => digits(member).contains(number),
                        None => member.contains('@') && member.to_lowercase().contains(&self.lower),
                    }
            })
    }
}
