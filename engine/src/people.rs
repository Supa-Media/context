//! What somebody other than the owner may do with the notes here.
//!
//! The workspace object decides who a person is and which folders and notes are open to them, and sends that with
//! every command as settings by id: no name of anything closed leaves this Mac. Here the nearest setting from a note
//! upwards wins, as it does in the cloud, read in the same SQLite transaction as the note itself.
//!
//! A setting says who a place is open to, and this Mac says what may be read by it. A note is `placed` under the
//! folder it arrived in, was shared in, or was put in by somebody who was already let in there. One its owner made or
//! moved here is not, so it stays closed to everybody else until the owner shares it or the folder it is in.
use crate::{
    body,
    files::{self, Into as Place},
    index, looks, record,
    together::{self, Change},
    tree, Command, Engine, Error, Node, Result, Role,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// Where the owner's Delete puts things, and so everybody's.
const TRASH: &str = "trash";
/// The audience every member is in. Any other names one list, which only its owner may change.
const TEAM: &str = "team";

const VIEW: u8 = 1;
const EDIT: u8 = 2;

/// How far one person may go in one place, and which audience lets them in.
#[derive(Debug, Clone, Deserialize)]
pub struct Reach(u8, String);

/// One person's settings by id. `root` is for another owner of the workspace; nobody else has one.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rules {
    /// Whose they are. What one person sends is kept apart from everybody else's until it has a place.
    #[serde(default)]
    pub who: String,
    #[serde(default)]
    pub root: Option<Reach>,
    pub set: HashMap<String, Reach>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Asked {
    List {
        parent: Option<String>,
    },
    Find {
        path: String,
    },
    Read {
        id: String,
    },
    Query {
        text: Option<String>,
        folder: Option<String>,
    },
    /// `private` is what the owner's own command carries. What is made here is as open as the folder it is in.
    Create {
        parent: Option<String>,
        name: String,
        kind: String,
        #[serde(default, rename = "private")]
        _private: bool,
        markdown: Option<String>,
    },
    Save {
        id: String,
        expected: i64,
        markdown: String,
    },
    Move {
        id: String,
        expected: i64,
        parent: Option<String>,
        name: String,
    },
    Trash {
        id: String,
        expected: i64,
    },
    Arrange {
        parent: Option<String>,
        ids: Vec<String>,
    },
    Sort {
        id: Option<String>,
        sort: Option<String>,
        #[serde(default)]
        inside: bool,
    },
    Icon {
        id: String,
        icon: Option<String>,
    },
    Looks,
    TogetherRead {
        id: Option<String>,
        path: Option<String>,
        document: Option<String>,
        #[serde(default)]
        brief: bool,
    },
    TogetherSave(Change),
    /// The answers of a form they may read, for somebody who may not open the note those are kept in (`people/answers.rs`).
    /// Only the gateway asks: it knows who is asking and what the form lets them do, and shows them none of it.
    AnswersRead {
        form: String,
        path: String,
    },
    AnswersSave {
        form: String,
        path: String,
        expected: i64,
        markdown: String,
    },
}

/// The same person's word on files. Their bytes are beside the database, so these are not one transaction with it.
#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum AskedFile {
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

struct Row {
    parent: Option<String>,
    name: String,
    kind: String,
    version: i64,
    placed: bool,
}

/// The whole tree as one person sees it.
struct Seen<'a> {
    rows: HashMap<String, Row>,
    rules: &'a Rules,
    /// Folders closed to them that hold something open: shown as the way to it, and nothing more.
    way: HashSet<String>,
}

/// The setting that lets them in: how far, for whom, and where it is set.
struct Let<'a> {
    level: u8,
    audience: &'a str,
    from: Option<&'a str>,
}

impl<'a> Seen<'a> {
    fn new(db: &Connection, rules: &'a Rules) -> Result<Self> {
        let rows = db
            .prepare_cached(
                "SELECT n.id,n.parent,n.name,n.kind,n.version,p.id IS NOT NULL
                 FROM nodes n LEFT JOIN placed p ON p.id=n.id AND p.parent IS n.parent",
            )?
            .query_map([], |r| {
                Ok((
                    r.get(0)?,
                    Row {
                        parent: r.get(1)?,
                        name: r.get(2)?,
                        kind: r.get(3)?,
                        version: r.get(4)?,
                        placed: r.get(5)?,
                    },
                ))
            })?
            .collect::<rusqlite::Result<_>>()?;
        let mut seen = Self {
            rows,
            rules,
            way: HashSet::new(),
        };
        let mut way = HashSet::new();
        for id in seen.rows.keys().filter(|id| seen.reach(id).is_some()) {
            let mut above = seen.rows[id].parent.as_ref();
            while let Some(up) = above.filter(|up| !way.contains(*up)) {
                way.insert(up.clone());
                above = seen.rows.get(up).and_then(|row| row.parent.as_ref());
            }
        }
        seen.way = way;
        Ok(seen)
    }

    /// The nearest setting from here up decides, and only through rows that are where they were let in.
    fn reach(&self, id: &str) -> Option<Let<'_>> {
        let mut at = id;
        for _ in 0..=self.rows.len() {
            let (key, row) = self.rows.get_key_value(at)?;
            if !row.placed {
                return None;
            }
            if let Some(Reach(level, audience)) = self.rules.set.get(at) {
                return (*level >= VIEW).then_some(Let {
                    level: *level,
                    audience,
                    from: Some(key),
                });
            }
            match &row.parent {
                Some(up) => at = up,
                None => {
                    let Reach(level, audience) = self.rules.root.as_ref()?;
                    return (*level >= VIEW).then_some(Let {
                        level: *level,
                        audience,
                        from: None,
                    });
                }
            }
        }
        None
    }

    /// One they may read. Closed and absent are the same answer.
    fn open(&self, id: &str) -> Result<Let<'_>> {
        self.reach(id).ok_or(Error::NotFound)
    }

    fn editable(&self, id: &str) -> Result<Let<'_>> {
        let held = self.open(id)?;
        if held.level < EDIT {
            return Err(Error::Forbidden);
        }
        Ok(held)
    }

    /// A folder whose rows they may put in order. The top of a workspace is its owners'.
    fn arranges(&self, folder: Option<&String>) -> Result<()> {
        match (folder, &self.rules.root) {
            (Some(id), _) => self.editable(id).map(|_| ()),
            (None, Some(Reach(level, _))) if *level >= EDIT => Ok(()),
            (None, _) => Err(Error::Forbidden),
        }
    }

    /// Whose it is, what they put in this folder: the audience that lets them edit there.
    fn makes_in(&self, folder: &str) -> Result<&str> {
        if !self.shown(folder) {
            return Err(Error::NotFound);
        }
        match self.reach(folder) {
            Some(held) if held.level >= EDIT => Ok(held.audience),
            _ => Err(Error::Forbidden),
        }
    }

    fn edits_somewhere(&self) -> Result<()> {
        let edits = |id: &String| self.reach(id).is_some_and(|held| held.level >= EDIT);
        if self.rows.keys().any(edits) {
            return Ok(());
        }
        Err(Error::Forbidden)
    }

    /// Whether a note they may read names this attachment, as the cloud asks before it opens one.
    fn names(&self, db: &Connection, attachment: &str) -> Result<bool> {
        let part = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-');
        let named = |text: &str| {
            text.match_indices(attachment).any(|(at, _)| {
                !text[..at].ends_with(part) && !text[at + attachment.len()..].starts_with(part)
            })
        };
        for (id, row) in &self.rows {
            if row.kind == "note" && self.reach(id).is_some() && named(&body(db, id, None)?) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn shown(&self, id: &str) -> bool {
        self.reach(id).is_some() || self.way.contains(id)
    }

    fn node(&self, id: &str) -> Result<Value> {
        let row = self.rows.get(id).ok_or(Error::NotFound)?;
        let mut path = row.name.clone();
        let mut above = row.parent.as_ref();
        while let Some(up) = above {
            let row = self.rows.get(up).ok_or(Error::NotFound)?;
            path = format!("{}/{path}", row.name);
            above = row.parent.as_ref();
        }
        let held = self.reach(id);
        let team = held.as_ref().is_some_and(|held| held.audience == TEAM);
        let mut node = json!(Node {
            id: id.into(),
            parent: row.parent.clone(),
            name: row.name.clone(),
            kind: row.kind.clone(),
            version: row.version,
            private: !team,
            team,
            placed: None,
            path,
        });
        node["editable"] = json!(held.is_some_and(|held| held.level >= EDIT));
        Ok(node)
    }

    fn below(&self, id: &str) -> Vec<&str> {
        let mut inside: HashMap<&str, Vec<&str>> = HashMap::new();
        for (key, row) in &self.rows {
            if let Some(up) = &row.parent {
                inside.entry(up).or_default().push(key);
            }
        }
        let mut found = vec![];
        let mut pending = vec![id];
        while let Some(at) = pending.pop() {
            for child in inside.remove(at).unwrap_or_default() {
                found.push(child);
                pending.push(child);
            }
        }
        found
    }

    /// Everything inside goes with a folder, so all of it has to be theirs to change.
    fn whole(&self, id: &str) -> Result<()> {
        for inside in self.below(id) {
            if self.reach(inside).is_none_or(|held| held.level < EDIT) {
                return Err(Error::Forbidden);
            }
        }
        Ok(())
    }
}

impl Engine {
    /// One command from somebody the workspace object let in, by the settings it sent.
    pub fn execute_for(&mut self, rules: &Rules, request: Value) -> Result<Value> {
        if request["op"]
            .as_str()
            .is_some_and(|op| op.starts_with("file_"))
        {
            let asked = serde_json::from_value(request)
                .map_err(|_| Error::Invalid("Invalid command".into()))?;
            return self.file_for(rules, asked);
        }
        let asked: Asked = serde_json::from_value(request)
            .map_err(|_| Error::Invalid("Invalid command".into()))?;
        let reads = matches!(
            asked,
            Asked::List { .. }
                | Asked::Find { .. }
                | Asked::Read { .. }
                | Asked::Query { .. }
                | Asked::AnswersRead { .. }
                | Asked::TogetherRead { .. }
                | Asked::Looks
        );
        if self.still && !reads {
            return Err(Error::Conflict("this workspace is moving".into()));
        }
        let tx = self.db.transaction_with_behavior(if reads {
            TransactionBehavior::Deferred
        } else {
            TransactionBehavior::Immediate
        })?;
        let answer = answer(&tx, rules, asked)?;
        tx.commit()?;
        Ok(answer)
    }

    fn file_for(&mut self, rules: &Rules, asked: AskedFile) -> Result<Value> {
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

fn answer(db: &Connection, rules: &Rules, asked: Asked) -> Result<Value> {
    let seen = Seen::new(db, rules)?;
    let sorted = |ids: Vec<&String>| -> Result<Value> {
        let mut nodes = ids
            .into_iter()
            .map(|id| seen.node(id))
            .collect::<Result<Vec<_>>>()?;
        nodes.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
        Ok(json!(nodes))
    };
    match asked {
        Asked::List { parent } => {
            if let Some(id) = &parent {
                folder(&seen, id)?;
            }
            let mut listed = sorted(
                seen.rows
                    .iter()
                    .filter(|(id, row)| row.parent == parent && seen.shown(id))
                    .map(|(id, _)| id)
                    .collect(),
            )?;
            looks::onto(db, parent.as_deref(), &mut listed, |id| {
                seen.reach(id).is_some()
            })?;
            Ok(listed)
        }
        Asked::Find { path } => match tree::find(db, &path, Role::Owner)? {
            Some(node) if seen.shown(&node.id) => {
                crate::found(db, seen.node(&node.id)?, |id| seen.reach(id).is_some())
            }
            _ => Ok(Value::Null),
        },
        Asked::Read { id } => {
            if !seen.shown(&id) {
                return Err(Error::NotFound);
            }
            if seen.rows[&id].kind != "note" {
                return Ok(json!({"node":seen.node(&id)?,"markdown":null}));
            }
            seen.open(&id)?;
            Ok(
                json!({"node":seen.node(&id)?,"markdown":body(db, &id, None)?,"together":together::etag(db, &id)?}),
            )
        }
        Asked::TogetherRead {
            id,
            path,
            document,
            brief,
        } => {
            // One closed to them and one that isn't there are the same answer.
            let id = together::which(db, id, path, document)?;
            seen.open(&id)?;
            crate::note(db, &id)?;
            together::read(db, seen.node(&id)?, &id, brief)
        }
        // Whoever opens a note first starts its shared document, which changes none of its words.
        Asked::TogetherSave(change) => {
            if change.markdown.is_some() {
                seen.editable(&change.id)?;
            } else {
                seen.open(&change.id)?;
            }
            let id = change.id.clone();
            together::save(db, change)?;
            Seen::new(db, rules)?.node(&id)
        }
        Asked::AnswersRead { form, path } => {
            let held = answers::of(db, &seen, &form, &path)?;
            Ok(json!({"id":held.node.id,"version":held.node.version,"markdown":held.markdown}))
        }
        Asked::AnswersSave {
            form,
            path,
            expected,
            markdown,
        } => {
            let held = answers::of(db, &seen, &form, &path)?;
            if answers::marker(&markdown) != answers::marker(&held.markdown) {
                return Err(Error::Forbidden);
            }
            let id = held.node.id;
            Engine::apply(
                db,
                Role::Owner,
                Command::Save {
                    id: id.clone(),
                    expected,
                    markdown,
                },
            )?;
            Ok(json!({"id":id,"version":tree::get(db, &id, Role::Owner)?.version}))
        }
        Asked::Query { text, folder: at } => {
            let within: Option<HashSet<&str>> = at
                .as_ref()
                .map(|id| folder(&seen, id).map(|()| seen.below(id).into_iter().collect()))
                .transpose()?;
            let found = index::query(db, text.as_deref(), &Value::Null)?;
            sorted(
                found
                    .iter()
                    .filter(|id| seen.reach(id).is_some())
                    .filter(|id| within.as_ref().is_none_or(|w| w.contains(id.as_str())))
                    .collect(),
            )
        }
        Asked::Create {
            parent,
            name,
            kind,
            markdown,
            ..
        } => {
            // The top of a workspace is its owner's.
            let up = parent.ok_or(Error::Forbidden)?;
            let team = seen.makes_in(&up)? == TEAM;
            if kind == "folder" && markdown.is_some() {
                return Err(Error::Invalid("folders cannot hold Markdown".into()));
            }
            let node = tree::create(db, Some(&up), &name, &kind, !team)?;
            if kind == "note" {
                record(db, &node, markdown.as_deref().unwrap_or_default())?;
            }
            place(db, &node.id, false)?;
            Seen::new(db, rules)?.node(&node.id)
        }
        Asked::Save {
            id,
            expected,
            markdown,
        } => {
            seen.editable(&id)?;
            Engine::apply(
                db,
                Role::Owner,
                Command::Save {
                    id: id.clone(),
                    expected,
                    markdown,
                },
            )?;
            Seen::new(db, rules)?.node(&id)
        }
        Asked::Move {
            id,
            expected,
            parent,
            name,
        } => {
            let from = seen.editable(&id)?;
            let stays = seen.rows[&id].parent == parent;
            if !stays {
                seen.whole(&id)?;
                // The top is its owner's, and a folder they can't see is no folder.
                let to = seen.editable(parent.as_ref().ok_or(Error::Forbidden)?)?;
                // Moving is never a way to open a note to more people. One with a setting of its own takes it along.
                let same = from.from == Some(id.as_str())
                    || from.from == to.from
                    || (from.audience == TEAM && to.audience == TEAM);
                if !same {
                    return Err(Error::Forbidden);
                }
            }
            let own: bool = db
                .query_row("SELECT own FROM placed WHERE id=?1", [&id], |r| r.get(0))
                .optional()?
                .unwrap_or(false);
            tree::relocate(db, &id, parent.as_deref(), &name, expected)?;
            place(db, &id, own)?;
            Seen::new(db, rules)?.node(&id)
        }
        Asked::Arrange { parent, ids } => {
            seen.arranges(parent.as_ref())?;
            looks::arrange(db, parent.as_deref(), &ids, |id| seen.shown(id))
        }
        Asked::Sort { id, sort, inside } => {
            seen.arranges(id.as_ref())?;
            let mut within = vec![];
            if inside {
                within = looks::sorted_inside(db, id.as_deref())?;
                within.retain(|id| seen.editable(id).is_ok());
            }
            looks::sort(db, id.as_deref(), sort.as_deref(), &within)
        }
        Asked::Icon { id, icon } => {
            seen.editable(&id)?;
            looks::icon(db, &id, icon.as_deref())
        }
        Asked::Looks => looks::all(db, |id| {
            if seen.reach(id).is_none() {
                return Ok(None);
            }
            Ok(seen.node(id)?["path"].as_str().map(str::to_owned))
        }),
        Asked::Trash { id, expected } => {
            seen.editable(&id)?;
            seen.whole(&id)?;
            let trash = match tree::find(db, TRASH, Role::Owner)? {
                Some(node) if node.kind == "folder" => node,
                Some(_) => return Err(Error::Conflict("no trash folder".into())),
                None => tree::create(db, None, TRASH, "folder", true)?,
            };
            let taken: HashSet<String> = tree::list(db, Some(&trash.id), Role::Owner)?
                .into_iter()
                .map(|node| node.name)
                .collect();
            let name = free(&seen.rows[&id].name, &taken);
            // Not placed there, so it is the owner's alone from now on.
            tree::relocate(db, &id, Some(&trash.id), &name, expected)?;
            Ok(json!({"trashed":id}))
        }
    }
}

fn folder(seen: &Seen, id: &str) -> Result<()> {
    if !seen.shown(id) {
        return Err(Error::NotFound);
    }
    if seen.rows[id].kind != "folder" {
        return Err(Error::Invalid("expected a folder".into()));
    }
    Ok(())
}

/// `name`, or the first free "name 2".
fn free(name: &str, taken: &HashSet<String>) -> String {
    let (stem, end) = match name.rsplit_once('.') {
        Some((stem, end)) if !stem.is_empty() => (stem, format!(".{end}")),
        _ => (name, String::new()),
    };
    let mut found = name.to_owned();
    let mut n = 2;
    while taken.contains(&found) {
        found = format!("{stem} {n}{end}");
        n += 1;
    }
    found
}

mod answers;
mod placed;
pub(crate) use placed::init;
use placed::place;
pub use placed::Shared;

#[cfg(test)]
mod tests;
