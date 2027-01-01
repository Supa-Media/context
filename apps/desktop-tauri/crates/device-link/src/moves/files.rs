//! Files on their way to this Mac: pictures, PDFs, sheets and anything else that is not a note. A bounded piece a
//! call, kept as it comes, so a move that stops carries on from the last piece.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine as _};

/// One piece, as the gateway cuts them (`apps/mcp/src/http/movingFiles.js`).
pub(super) const PIECE: usize = 4 * 1024 * 1024;
/// About how much one step carries, so the page can say how far it is.
pub(super) const STEP: usize = PIECE;
/// Room left on the disk for everything else that happens on it.
const SPARE: u64 = 200 * 1024 * 1024;

pub(super) fn encode(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

fn size(bytes: u64) -> String {
    let mb = bytes.div_ceil(1_000_000).max(1);
    if mb < 1000 {
        format!("{mb} MB")
    } else {
        format!("{:.1} GB", mb as f64 / 1000.0)
    }
}

impl<D: Door> Run<'_, D> {
    /// Why this many bytes do not fit on this Mac, in words, or nothing when they do or the disk will not say.
    pub(super) fn room_here(&self, bytes: u64) -> Result<Option<String>, Stop> {
        let needed = bytes.saturating_add(SPARE);
        let free = self.device(|d| Ok(d.free()))?;
        Ok(free.filter(|free| *free < needed).map(|free| {
            format!(
                "This workspace needs {} free on this computer, which has {}. Make some room, then try again.",
                size(needed),
                size(free)
            )
        }))
    }

    /// Files up to about one step's worth. One changed or gone since the list is left for the next list to decide.
    pub(super) async fn fetch_files(
        &self,
        missing: &mut Vec<String>,
        s: &mut Session,
    ) -> Result<(), Stop> {
        let mut got = 0;
        while let Some(id) = missing.first().cloned() {
            let item = s.listed.get(&id).cloned().ok_or(stop(503))?;
            let unkept = || Stop {
                items: vec![item.path.clone()],
                ..stop(422)
            };
            // A big one takes several steps: carried on from what is here, once its hash was heard.
            let mut at = match s.part.take() {
                Some((part, hash, whole)) if part == id => {
                    self.device(|d| d.moving(self.id)?.arrived(&hash, whole))?
                }
                _ => 0,
            };
            loop {
                if got >= STEP {
                    return Ok(());
                }
                let mut wanted = json!({"etag":item.etag,"at":at});
                let field = if item.kind == "attachment" {
                    "attachment"
                } else {
                    "id"
                };
                wanted[field] = json!(id);
                let answer = match self.ask("file", wanted).await {
                    Err(No::Refused { code, .. }) if code == "CHANGED" || code == "NOT_FOUND" => {
                        break;
                    }
                    Err(No::Refused { code, .. }) if code == "TOO_LARGE" => return Err(unkept()),
                    answer => answer?,
                };
                let whole = answer["size"].as_u64().ok_or(stop(503))?;
                let hash = answer["hash"].as_str().ok_or(stop(503))?;
                let bytes = answer["data"]
                    .as_str()
                    .and_then(|data| STANDARD.decode(data).ok())
                    .ok_or(stop(503))?;
                // One that came bent is dropped by the engine and asked for again from its start.
                let have = self
                    .device(|d| d.moving(self.id)?.arrive(hash, whole, at, &bytes))
                    .map_err(|why| if why.status == 400 { stop(503) } else { why })?;
                if have == at + bytes.len() as u64 {
                    got += bytes.len().max(1);
                }
                s.part = Some((id.clone(), hash.to_owned(), whole));
                if have == whole {
                    s.part = None;
                    let etag = item.etag.as_deref().unwrap_or_default();
                    self.device(|d| {
                        d.moving(self.id)?
                            .settle(&id, &item.kind, etag, hash, whole)
                    })?;
                    break;
                }
                // What an earlier try left counts, however far it got. Never the same piece twice in a row.
                if have <= at {
                    return Err(stop(503));
                }
                at = have;
            }
            missing.retain(|left| *left != id);
        }
        Ok(())
    }
}
