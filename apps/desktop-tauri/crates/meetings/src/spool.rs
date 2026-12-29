//! Audio nobody has transcribed yet, kept on this computer until somebody has.
//!
//! The phone's rules (`docs/decisions/meetings/capture-plumbing.md`): a piece
//! is written down before it is sent, and goes only when its words are safe.
//! There is no limit on how much or how long. One folder per meeting, one file
//! per piece, and the file's name is all that is known about it.
//!
//! Every file is sealed with a key from the system's keychain. With no
//! keychain, nothing is kept.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use aws_lc_rs::aead::{Aad, Nonce, RandomizedNonceKey, AES_256_GCM, NONCE_LEN};
use context_connection::Owner;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::audio::AudioFrame;
use crate::protocol::{is_meeting_id, now_ms, Channel};

/// The key the audio is sealed with, or `None` where there is nowhere safe to
/// keep one. May block, so it is asked once and off the main thread.
pub type AudioKey = Arc<dyn Fn() -> Option<[u8; 32]> + Send + Sync>;

const ABOUT: &str = "about.json";
const WAITING: &str = "audio";
const SET_ASIDE: &str = "refused";

/// What a meeting's folder says about it, besides its audio.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct About {
    pub local: bool,
    pub since_ms: i64,
    /// The page started it, so the page asks for its note.
    pub page: bool,
    /// Whether anything has said yet which workspace it belongs to.
    pub addressed: bool,
    pub context: Option<String>,
    /// The ending, held back until the audio is in: the gateway takes no more
    /// words once the note is written.
    pub finalize: Option<Value>,
    /// Whose meeting it is. It goes out on that person's connection and no
    /// other, and with nobody named here it stays on this computer.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner: Option<Owner>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Piece {
    pub session: String,
    pub channel: Channel,
    pub index: u64,
    pub at_ms: u64,
    pub duration_ms: u64,
}

impl Piece {
    pub fn of(session: &str, index: u64, frame: &AudioFrame) -> Self {
        Self {
            session: session.to_owned(),
            channel: frame.channel,
            index,
            at_ms: frame.at_ms,
            duration_ms: frame.duration_ms,
        }
    }

    fn name(&self) -> String {
        format!(
            "{:06}_{}_{}_{}",
            self.index,
            self.channel.as_str(),
            self.at_ms,
            self.duration_ms
        )
    }

    fn read(session: &str, name: &str) -> Option<Self> {
        let mut parts = name.split('_');
        let index = parts.next()?.parse().ok()?;
        let channel = match parts.next()? {
            "mic" => Channel::Mic,
            "system" => Channel::System,
            _ => return None,
        };
        let piece = Self {
            session: session.to_owned(),
            channel,
            index,
            at_ms: parts.next()?.parse().ok()?,
            duration_ms: parts.next()?.parse().ok()?,
        };
        parts.next().is_none().then_some(piece)
    }
}

pub struct Spool {
    root: PathBuf,
    /// False in a second copy of the app: the first one owns what is here.
    ours: bool,
    ask: AudioKey,
    key: OnceLock<RandomizedNonceKey>,
    /// One asks at a time, so two can never each make a key.
    asking: Mutex<()>,
}

impl Spool {
    pub fn new(data_dir: &Path, ours: bool, ask: AudioKey) -> Self {
        Self {
            root: data_dir.join("meeting-audio"),
            ours,
            ask,
            key: OnceLock::new(),
            asking: Mutex::default(),
        }
    }

    fn key(&self) -> io::Result<&RandomizedNonceKey> {
        let _asking = self.asking.lock().unwrap();
        if let Some(key) = self.key.get() {
            return Ok(key);
        }
        // Asked again next time: a keychain that is locked now may open later.
        let key = self.ours.then(|| (self.ask)()).flatten();
        if key.is_none() {
            log::warn!(
                "meeting_audio_not_kept no key from the keychain, or another copy of the app"
            );
        }
        key.and_then(|key| RandomizedNonceKey::new(&AES_256_GCM, &key).ok())
            .map(|key| self.key.get_or_init(|| key))
            .ok_or_else(|| io::Error::other("there is no key to seal audio with"))
    }

    /// Ask for the key now, so the first piece of a meeting does not wait for it.
    pub fn ready(&self) {
        let _ = self.key();
    }

    fn folder(&self, session: &str) -> io::Result<PathBuf> {
        if self.ours && is_meeting_id(session) {
            Ok(self.root.join(session))
        } else {
            Err(io::ErrorKind::InvalidInput.into())
        }
    }

    fn file(&self, piece: &Piece, state: &str) -> io::Result<PathBuf> {
        let name = format!("{}.{state}", piece.name());
        Ok(self.folder(&piece.session)?.join(name))
    }

    /// On disk before it returns. `about` is written with a meeting's first piece.
    pub fn keep(&self, piece: &Piece, data: &[u8], about: &About) -> io::Result<()> {
        let sealed = self.seal(piece, data, about)?;
        replace(&self.file(piece, WAITING)?, &sealed)?;
        removed(fs::remove_file(self.tail(piece)?));
        Ok(())
    }

    fn tail(&self, piece: &Piece) -> io::Result<PathBuf> {
        Ok(self.folder(&piece.session)?.join(format!("{}.tail", piece.channel.as_str())))
    }

    // Only the latest encrypted snapshot per input is needed. Keep the name
    // in the same atomic write, authenticated by the existing piece AAD.
    pub fn checkpoint(&self, piece: &Piece, data: &[u8], about: &About) -> io::Result<()> {
        let mut bytes = piece.name().into_bytes();
        bytes.push(b'\n');
        bytes.extend(self.seal(piece, data, about)?);
        replace(&self.tail(piece)?, &bytes)
    }

    pub fn forget_tails(&self, session: &str) {
        if let Ok(folder) = self.folder(session) {
            for channel in [Channel::Mic, Channel::System] {
                removed(fs::remove_file(folder.join(format!("{}.tail", channel.as_str()))));
            }
        }
    }

    pub fn recover_tails(&self) {
        for (session, _) in self.meetings() {
            let Ok(folder) = self.folder(&session) else { continue };
            for channel in [Channel::Mic, Channel::System] {
                let path = folder.join(format!("{}.tail", channel.as_str()));
                let Ok(bytes) = fs::read(&path) else { continue };
                let Some(split) = bytes.iter().position(|&b| b == b'\n') else { continue };
                let Ok(name) = std::str::from_utf8(&bytes[..split]) else { continue };
                let Some(piece) = Piece::read(&session, name) else { continue };
                if piece.channel != channel || name != piece.name() { continue; }
                // Crash between committing the full slice and retiring its snapshot.
                let complete = self.waiting(&session).iter().any(|p|
                    p.channel == channel && p.index == piece.index);
                if complete || replace(&folder.join(format!("{name}.{WAITING}")), &bytes[split+1..]).is_ok() {
                    removed(fs::remove_file(path));
                }
            }
        }
    }

    fn seal(&self, piece: &Piece, data: &[u8], about: &About) -> io::Result<Vec<u8>> {
        let key = self.key()?;
        if !self.folder(&piece.session)?.join(ABOUT).exists() {
            self.describe(&piece.session, about)?;
        }
        let mut sealed = Vec::with_capacity(NONCE_LEN + data.len() + AES_256_GCM.tag_len());
        sealed.extend_from_slice(data);
        let nonce = key
            .seal_in_place_append_tag(seal_of(piece), &mut sealed)
            .map_err(|_| io::Error::other("the audio could not be sealed"))?;
        sealed.splice(0..0, *nonce.as_ref());
        Ok(sealed)
    }

    /// `NotFound` when it has already gone, `InvalidData` when it is not ours
    /// to open.
    pub fn read(&self, piece: &Piece) -> io::Result<Vec<u8>> {
        let mut sealed = fs::read(self.file(piece, WAITING)?)?;
        let unreadable = || io::Error::from(io::ErrorKind::InvalidData);
        let (nonce, _) = sealed
            .split_first_chunk::<NONCE_LEN>()
            .ok_or_else(unreadable)?;
        let nonce = Nonce::from(nonce);
        let mut data = sealed.split_off(NONCE_LEN);
        let length = self
            .key()?
            .open_in_place(nonce, seal_of(piece), &mut data)
            .map_err(|_| unreadable())?
            .len();
        data.truncate(length);
        Ok(data)
    }

    /// Its words are safe, so it goes.
    pub fn done(&self, piece: &Piece) {
        if let Ok(file) = self.file(piece, WAITING) {
            removed(fs::remove_file(file));
        }
    }

    /// Refused for its own sake. It stays on this computer, is not sent again,
    /// and no longer holds up the note.
    pub fn set_aside(&self, piece: &Piece) {
        if let (Ok(from), Ok(to)) = (self.file(piece, WAITING), self.file(piece, SET_ASIDE)) {
            removed(fs::rename(from, to));
        }
    }

    /// What is still to be sent for one meeting, in the order it was heard.
    pub fn waiting(&self, session: &str) -> Vec<Piece> {
        let mut pieces: Vec<_> = self
            .folder(session)
            .into_iter()
            .flat_map(|folder| names(&folder))
            .filter_map(|name| Piece::read(session, name.strip_suffix(WAITING)?.strip_suffix('.')?))
            .collect();
        pieces.sort_by_key(|piece| (piece.at_ms, piece.index, piece.channel.as_str()));
        pieces
    }

    /// Every meeting with a folder here, the oldest first.
    pub fn meetings(&self) -> Vec<(String, About)> {
        if !self.ours {
            return vec![];
        }
        let mut meetings: Vec<_> = names(&self.root)
            .into_iter()
            .filter(|name| is_meeting_id(name))
            .map(|session| {
                let about = self.about(&session).unwrap_or_default();
                (session, about)
            })
            .collect();
        meetings.sort_by_key(|(_, about)| about.since_ms);
        meetings
    }

    pub fn about(&self, session: &str) -> Option<About> {
        let text = fs::read(self.folder(session).ok()?.join(ABOUT)).ok()?;
        serde_json::from_slice(&text).ok()
    }

    pub fn describe(&self, session: &str, about: &About) -> io::Result<()> {
        let folder = self.folder(session)?;
        private_folder(&folder)?;
        let mut about = about.clone();
        if about.since_ms == 0 {
            about.since_ms = now_ms();
        }
        replace(&folder.join(ABOUT), &serde_json::to_vec(&about)?)
    }

    /// The meeting is over and its note asked for. Only audio that was set
    /// aside stays.
    pub fn finished(&self, session: &str) {
        let Ok(folder) = self.folder(session) else {
            return;
        };
        if names(&folder).iter().any(|name| name.ends_with(SET_ASIDE) || name.ends_with(".tail")) {
            if let Some(about) = self.about(session).filter(|about| about.finalize.is_some()) {
                let finalize = None;
                let _ = self.describe(session, &About { finalize, ..about });
            }
        } else {
            removed(fs::remove_dir_all(folder));
        }
    }
}

/// Bound to its meeting and its place in it, so a file that was moved or
/// renamed does not open as somebody else's words.
fn seal_of(piece: &Piece) -> Aad<String> {
    Aad::from(format!("{}/{}", piece.session, piece.name()))
}

fn names(folder: &Path) -> Vec<String> {
    fs::read_dir(folder)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .collect()
}

fn removed(result: io::Result<()>) {
    if let Err(error) = result.or_else(|error| match error.kind() {
        io::ErrorKind::NotFound => Ok(()),
        _ => Err(error),
    }) {
        log::error!("meeting_audio_not_removed {error}");
    }
}

fn private_folder(folder: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(folder)
}

/// Written beside its place and moved into it, so a crash leaves the old file
/// or the new one and never half of either.
pub(crate) fn replace(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let temporary = path.with_extension("part");
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file: File = options.open(&temporary)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&temporary, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MEETING: &str = "mtg_aaaaaaaaaaaaaaaaaaaa";

    fn spool(folder: &Path, key: u8) -> Spool {
        Spool::new(folder, true, Arc::new(move || Some([key; 32])))
    }

    fn piece(channel: Channel, index: u64) -> Piece {
        Piece {
            session: MEETING.into(),
            channel,
            index,
            at_ms: index * 20_000,
            duration_ms: 20_000,
        }
    }

    #[test]
    fn crash_restores_only_the_latest_partial_per_channel() {
        let folder = tempfile::tempdir().unwrap();
        let live = spool(folder.path(), 1);
        let mut mic = piece(Channel::Mic, 0);
        let system = piece(Channel::System, 0);
        let about = About { local: true, ..Default::default() };
        mic.duration_ms = 100;
        live.checkpoint(&mic, b"first", &about).unwrap();
        mic.duration_ms = 200;
        live.checkpoint(&mic, b"latest", &about).unwrap();
        live.checkpoint(&system, b"other", &about).unwrap();
        assert!(live.waiting(MEETING).is_empty());
        let full = piece(Channel::System, 0);
        live.keep(&full, b"complete", &about).unwrap();
        // Simulate interruption before cleanup of the previous snapshot.
        live.checkpoint(&system, b"other", &about).unwrap();
        drop(live);
        let next = spool(folder.path(), 1);
        next.recover_tails();
        next.recover_tails();
        assert_eq!(next.waiting(MEETING).len(), 2);
        assert_eq!(next.read(&mic).unwrap(), b"latest");
        assert_eq!(next.read(&full).unwrap(), b"complete");
        assert!(next.about(MEETING).unwrap().local);
    }

    #[test]
    fn a_piece_comes_back_whole_and_only_with_its_own_key_and_name() {
        let folder = tempfile::tempdir().unwrap();
        let kept = spool(folder.path(), 1);
        let first = piece(Channel::Mic, 0);
        kept.keep(&first, b"RIFF some speech", &About::default())
            .unwrap();
        assert_eq!(kept.read(&first).unwrap(), b"RIFF some speech");

        let on_disk = fs::read(kept.file(&first, WAITING).unwrap()).unwrap();
        assert!(!on_disk.windows(6).any(|bytes| bytes == b"speech"));
        let refused = |result: io::Result<Vec<u8>>| result.unwrap_err().kind();
        assert_eq!(
            refused(spool(folder.path(), 2).read(&first)),
            io::ErrorKind::InvalidData
        );
        let other = piece(Channel::System, 0);
        fs::copy(
            kept.file(&first, WAITING).unwrap(),
            kept.file(&other, WAITING).unwrap(),
        )
        .unwrap();
        assert_eq!(refused(kept.read(&other)), io::ErrorKind::InvalidData);
    }

    #[test]
    fn pieces_come_back_in_the_order_they_were_heard() {
        let folder = tempfile::tempdir().unwrap();
        let kept = spool(folder.path(), 1);
        for index in [10, 2, 0] {
            for channel in [Channel::System, Channel::Mic] {
                kept.keep(&piece(channel, index), b"x", &About::default())
                    .unwrap();
            }
        }
        // A crash halfway through a write.
        fs::write(
            folder
                .path()
                .join("meeting-audio")
                .join(MEETING)
                .join("000099_mic_1_1.part"),
            b"x",
        )
        .unwrap();
        let order: Vec<_> = kept
            .waiting(MEETING)
            .into_iter()
            .map(|piece| (piece.index, piece.channel.as_str()))
            .collect();
        assert_eq!(
            order,
            [
                (0, "mic"),
                (0, "system"),
                (2, "mic"),
                (2, "system"),
                (10, "mic"),
                (10, "system")
            ]
        );
    }

    #[cfg(unix)]
    #[test]
    fn nobody_else_on_the_computer_can_open_the_folder() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let kept = spool(folder.path(), 1);
        kept.keep(&piece(Channel::Mic, 0), b"x", &About::default())
            .unwrap();
        let mode = |path: PathBuf| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(kept.root.join(MEETING)), 0o700);
        assert_eq!(
            mode(kept.file(&piece(Channel::Mic, 0), WAITING).unwrap()),
            0o600
        );
    }

    #[test]
    fn a_name_that_is_not_a_meeting_reaches_no_folder() {
        let folder = tempfile::tempdir().unwrap();
        let kept = spool(folder.path(), 1);
        for session in ["..", "../elsewhere", "mtg_short", ""] {
            let stray = Piece {
                session: session.into(),
                ..piece(Channel::Mic, 0)
            };
            assert!(kept.keep(&stray, b"x", &About::default()).is_err());
            kept.finished(session);
        }
        assert!(folder.path().exists());
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 0);
    }

    #[test]
    fn with_no_key_nothing_is_written() {
        let folder = tempfile::tempdir().unwrap();
        let kept = Spool::new(folder.path(), true, Arc::new(|| None));
        assert!(kept
            .keep(&piece(Channel::Mic, 0), b"x", &About::default())
            .is_err());
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_keychain_that_opens_later_is_asked_again_and_then_left_alone() {
        let folder = tempfile::tempdir().unwrap();
        let asked = Arc::new(Mutex::new(0));
        let count = asked.clone();
        let ask = move || {
            let mut asked = count.lock().unwrap();
            *asked += 1;
            (*asked > 1).then_some([7; 32])
        };
        let kept = Spool::new(folder.path(), true, Arc::new(ask));
        let keep = |index| kept.keep(&piece(Channel::Mic, index), b"x", &About::default());
        assert!(keep(0).is_err());
        assert!(keep(1).is_ok());
        assert!(keep(2).is_ok());
        assert_eq!(*asked.lock().unwrap(), 2);
    }
}
