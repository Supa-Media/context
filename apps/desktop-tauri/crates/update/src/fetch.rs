//! Getting the feed and the zip.
//!
//! macOS has `/usr/bin/curl` built in, so an update brings no network code of
//! its own. Arguments are passed as a list, never through a shell.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};

const CURL: &str = "/usr/bin/curl";

pub trait Fetch: Send + Sync {
    /// Write `url` to `into`, refusing more than `limit` bytes.
    fn fetch(&self, url: &str, into: &Path, limit: u64) -> io::Result<()>;
}

/// `https` only, through redirects too.
pub struct Curl;

impl Fetch for Curl {
    fn fetch(&self, url: &str, into: &Path, limit: u64) -> io::Result<()> {
        if !url.starts_with("https://") {
            return Err(io::Error::other("only https is fetched"));
        }
        let mut child = Command::new(CURL)
            // `-q` must be first: it is what stops a ~/.curlrc from adding options.
            .args([
                "-q",
                "--silent",
                "--fail",
                "--location",
                "--max-redirs",
                "5",
            ])
            .args(["--proto", "=https", "--proto-redir", "=https", "--tlsv1.2"])
            // Gives up on a stalled connection, not on a slow one.
            .args([
                "--connect-timeout",
                "30",
                "--speed-limit",
                "1",
                "--speed-time",
                "60",
            ])
            .args(["--user-agent", "Context-Desktop", "--url", url])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let body = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::other("no output"))?;
        // Counted here rather than with `--max-filesize`, which older curls only
        // apply when the server says the length up front.
        let copied = copy_at_most(body, into, limit);
        if copied.is_err() {
            let _ = child.kill();
        }
        let status = child.wait()?;
        copied?;
        if status.success() {
            Ok(())
        } else {
            Err(io::Error::other(format!(
                "curl stopped with {}",
                status.code().unwrap_or(-1)
            )))
        }
    }
}

fn copy_at_most(from: impl Read, into: &Path, limit: u64) -> io::Result<()> {
    let mut file = File::create(into)?;
    let copied = io::copy(&mut from.take(limit + 1), &mut file)?;
    file.flush()?;
    if copied > limit {
        let _ = fs::remove_file(into);
        return Err(io::Error::other("the download is larger than it should be"));
    }
    Ok(())
}
