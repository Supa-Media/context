//! Reading `latest-mac.yml`, the file a release says what it holds with.
//!
//! It is written by our own release step in the shape `electron-builder` uses,
//! which installed Electron copies already read. Only the few lines needed here
//! are understood, and anything unexpected is a refusal: this file arrives over
//! the network and decides what gets downloaded.

use base64::Engine;
use semver::Version;

/// Where a release's files are. `latest` is whichever release GitHub calls that.
pub const RELEASES: &str = "https://github.com/Supa-Media/context/releases";
pub const FEED_NAME: &str = "latest-mac.yml";

pub const MAX_FEED_BYTES: u64 = 64 * 1024;
const MAX_ZIP_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arch {
    Arm64,
    X64,
}

impl Arch {
    /// The processor this copy was built for.
    pub fn current() -> Self {
        if cfg!(target_arch = "aarch64") {
            Self::Arm64
        } else {
            Self::X64
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Release {
    pub version: Version,
    pub file: String,
    pub sha512: [u8; 64],
    pub size: u64,
    /// A Darwin kernel version, which is how the Electron updater compares it.
    pub minimum_system: Option<Version>,
}

impl Release {
    /// The file of this very version, so a release made between reading the
    /// feed and downloading cannot mix the two.
    pub fn url(&self, releases: &str) -> String {
        format!("{releases}/download/v{}/{}", self.version, self.file)
    }

    pub fn is_for(&self, current: &Version, system: &Version) -> bool {
        self.version > *current
            && self
                .minimum_system
                .as_ref()
                .is_none_or(|floor| system >= floor)
    }
}

#[derive(Default)]
struct Entry<'a> {
    url: Option<&'a str>,
    sha512: Option<&'a str>,
    size: Option<&'a str>,
}

/// The release in `text`, with the zip for `arch`.
pub fn parse(text: &str, arch: Arch) -> Result<Release, &'static str> {
    let mut version = None;
    let mut minimum = None;
    let mut entries: Vec<Entry> = Vec::new();
    let mut in_files = false;

    for line in text.lines() {
        let nested = line.starts_with([' ', '-']);
        let (starts_entry, rest) = match line.trim_start().strip_prefix("- ") {
            Some(rest) => (true, rest),
            None => (false, line.trim_start()),
        };
        let Some((key, value)) = rest.split_once(':') else {
            continue;
        };
        let value = value.trim().trim_matches(['\'', '"']);
        if !nested {
            in_files = key == "files";
            match key {
                "version" => version = Some(value),
                "minimumSystemVersion" => minimum = Some(value),
                _ => {}
            }
        } else if in_files {
            if starts_entry {
                entries.push(Entry::default());
            }
            let entry = entries.last_mut().ok_or("the file list is malformed")?;
            match key {
                "url" => entry.url = Some(value),
                "sha512" => entry.sha512 = Some(value),
                "size" => entry.size = Some(value),
                _ => {}
            }
        }
    }

    let version = version
        .and_then(|text| Version::parse(text).ok())
        .ok_or("there is no version")?;
    let minimum_system = match minimum {
        None => None,
        Some(text) => Some(Version::parse(text).map_err(|_| "the system version is malformed")?),
    };
    // The same choice electron-updater makes: `arm64` in the name or not.
    let entry = entries
        .iter()
        .find(|entry| {
            entry.url.is_some_and(|url| {
                url.ends_with(".zip") && url.contains("arm64") == (arch == Arch::Arm64)
            })
        })
        .ok_or("there is no download for this Mac")?;
    let file = entry.url.unwrap_or_default();
    if file.starts_with('.')
        || !file
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
    {
        return Err("the file name is not one of ours");
    }
    let sha512 = entry
        .sha512
        .and_then(|text| base64::engine::general_purpose::STANDARD.decode(text).ok())
        .and_then(|bytes| bytes.try_into().ok())
        .ok_or("the checksum is malformed")?;
    let size = entry
        .size
        .and_then(|text| text.parse().ok())
        .filter(|size| (1..=MAX_ZIP_BYTES).contains(size))
        .ok_or("the size is malformed")?;
    Ok(Release {
        version,
        file: file.to_owned(),
        sha512,
        size,
        minimum_system,
    })
}
