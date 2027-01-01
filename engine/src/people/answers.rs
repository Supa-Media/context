//! The note a form keeps its answers in, for somebody who may read the form and not that note.
//!
//! Anybody who may read a form may answer it, as in the cloud, though they can't open what others answered. What lets
//! them is the form itself, read here: it has to be open to them and name that note, and that note has to be the answers
//! of a form with that id already. A sheet (`.csv`, a note here like any text) has no line to name its form: its first
//! columns say what it is, as they do in the cloud (`apps/mcp/src/forms/csvResponses.js`). So nobody reaches another note this way, and every other case is one answer: not found.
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
    let of = kept_for(&node, &markdown).ok_or(Error::NotFound)?;
    if !collects(&text, of, path) {
        return Err(Error::NotFound);
    }
    Ok(Answers { node, markdown })
}

/// Whose answers this is: a form's by its id, or `Any` form's that names it. Nothing where it is no answers file.
#[derive(Debug, PartialEq, Clone, Copy)]
pub(super) enum For<'a> {
    Form(&'a str),
    Any,
}

pub(super) fn kept_for<'a>(node: &Node, text: &'a str) -> Option<For<'a>> {
    if node.name.to_lowercase().ends_with(".csv") {
        return is_sheet(text).then_some(For::Any);
    }
    marker(text).map(For::Form)
}

/// Whether the first columns are `Id,By,At`, whatever type or width a person gave each (`Id:text:w90`).
fn is_sheet(text: &str) -> bool {
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    let line = lines.find(|line| !line.trim().is_empty());
    let mut cells = line.unwrap_or("").split(',').map(|cell| {
        let cell = cell.trim().trim_matches('"');
        cell.split(':').next().unwrap_or("").trim()
    });
    ["Id", "By", "At"]
        .iter()
        .all(|name| cells.next() == Some(name))
}

/// Which form a note's first line says it holds the answers of (`apps/mcp/src/forms/render.js` `responsesMarker`).
fn marker(markdown: &str) -> Option<&str> {
    let line = markdown.lines().next()?.trim();
    let said = line.strip_prefix("<!--")?.strip_suffix("-->")?.trim();
    let (id, layout) = said
        .strip_prefix("context:form responses id=")?
        .split_once(" layout=")?;
    (!id.is_empty() && matches!(layout, "table" | "sections")).then_some(id)
}

/// Whether a form block in `text` is that form and keeps its answers at `path`. The gateway reads a form whole; fences are
/// told here as it tells them (`apps/mcp/src/forms/parseBlock.js`).
fn collects(text: &str, of: For, path: &str) -> bool {
    let mut open: Option<(&str, bool)> = None;
    let (mut named, mut kept) = (false, false);
    for line in text.lines() {
        match (open, fence(line)) {
            (None, Some((mark, info))) => {
                open = Some((mark, info.eq_ignore_ascii_case("form")));
                (named, kept) = (false, false);
            }
            (Some((with, form)), Some((mark, ""))) if mark.starts_with(with) => {
                if form && named && kept {
                    return true;
                }
                open = None;
            }
            (Some((_, true)), _) => match line.split_once(':') {
                Some((key, value)) if key.trim_end() == "id" => {
                    named = of == For::Any || of == For::Form(value.trim());
                }
                Some((key, value)) if key.trim_end() == "responses" => {
                    let parts = value.trim().split('/').filter(|part| !part.is_empty());
                    kept = parts.eq(path.split('/'));
                }
                _ => {}
            },
            _ => {}
        }
    }
    false
}

/// A line that opens or closes a fence: its mark, and the one word after it.
fn fence(line: &str) -> Option<(&str, &str)> {
    let at = line.trim();
    let first = at
        .chars()
        .next()
        .filter(|first| matches!(first, '`' | '~'))?;
    let info = at.trim_start_matches(first);
    let mark = &at[..at.len() - info.len()];
    let info = info.trim_start();
    let plain = !info.contains(|c: char| c.is_whitespace() || matches!(c, '`' | '~'));
    (mark.len() >= 3 && line.len() - line.trim_start().len() <= 3 && plain).then_some((mark, info))
}
