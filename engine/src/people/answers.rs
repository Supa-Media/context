//! The note a form keeps its answers in, for somebody who may read the form and not that note.
//!
//! Anybody who may read a form may answer it, as in the cloud, though they can't open what others answered. What lets
//! them is the form itself, read here: it has to be open to them and name that note, and that note has to be the answers
//! of a form with that id already. So nobody reaches another note this way, and every other case is one answer: not found.
use super::Seen;
use crate::{body, note, tree, Error, Node, Result, Role};
use rusqlite::Connection;

pub(super) struct Answers {
    pub node: Node,
    pub markdown: String,
}

pub(super) fn of(db: &Connection, seen: &Seen, form: &str, path: &str) -> Result<Answers> {
    seen.open(form)?;
    let text = match note(db, form) {
        Ok(_) => body(db, form, None)?,
        Err(_) => return Err(Error::NotFound),
    };
    let node = tree::find(db, path, Role::Owner)?
        .filter(|node| node.kind == "note" && node.id != form)
        .ok_or(Error::NotFound)?;
    let markdown = body(db, &node.id, None)?;
    let id = marker(&markdown).ok_or(Error::NotFound)?;
    if !collects(&text, id, path) {
        return Err(Error::NotFound);
    }
    Ok(Answers { node, markdown })
}

/// Which form a note's first line says it holds the answers of (`apps/mcp/src/forms/render.js` `responsesMarker`).
pub(super) fn marker(markdown: &str) -> Option<&str> {
    let line = markdown.lines().next()?.trim();
    let said = line.strip_prefix("<!--")?.strip_suffix("-->")?.trim();
    let (id, layout) = said
        .strip_prefix("context:form responses id=")?
        .split_once(" layout=")?;
    (!id.is_empty() && matches!(layout, "table" | "sections")).then_some(id)
}

/// Whether a form block in `text` has this id and keeps its answers at `path`. The gateway is who reads a form whole.
fn collects(text: &str, id: &str, path: &str) -> bool {
    let mut fence: Option<(&str, bool)> = None;
    let (mut named, mut kept) = (false, false);
    for line in text.lines() {
        let at = line.trim();
        let mark = &at[..at.len() - at.trim_start_matches(['`', '~']).len()];
        let Some((opened, form)) = fence else {
            if mark.len() >= 3 && line.len() - line.trim_start().len() <= 3 {
                fence = Some((mark, at[mark.len()..].trim().eq_ignore_ascii_case("form")));
                (named, kept) = (false, false);
            }
            continue;
        };
        if at == mark && mark.len() >= opened.len() && mark.as_bytes()[0] == opened.as_bytes()[0] {
            if form && named && kept {
                return true;
            }
            fence = None;
        } else if let Some((key, value)) = line.split_once(':').filter(|_| form) {
            match key.trim_end() {
                "id" => named = value.trim() == id,
                "responses" => kept = value.trim().trim_start_matches('/') == path,
                _ => {}
            }
        }
    }
    false
}
