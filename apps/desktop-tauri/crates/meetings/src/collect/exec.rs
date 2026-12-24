//! Run one system tool and read what it printed, within a time limit.

#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use super::Refused;

const MAX_OUTPUT: u64 = 4 * 1024 * 1024;

/// `program` is an absolute path, and there is no shell. What the tool said on
/// its error stream is not kept: it can quote a window's title.
pub fn run(program: &str, args: &[&str], limit: Duration) -> Result<String, Refused> {
    let failed = |why: &str| Refused::Failed(format!("{program} {why}"));
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| failed("did not start"))?;
    let stdout = child.stdout.take().ok_or_else(|| failed("has no output"))?;
    let (done, read) = mpsc::channel();
    thread::spawn(move || {
        let mut text = Vec::new();
        let result = stdout.take(MAX_OUTPUT).read_to_end(&mut text).map(|_| text);
        let _ = done.send(result);
    });
    let text = read.recv_timeout(limit);
    if text.is_err() {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|_| failed("was lost"))?;
    match text {
        Err(_) => Err(failed("took too long")),
        Ok(Ok(text)) if status.success() => Ok(String::from_utf8_lossy(&text).into_owned()),
        Ok(_) => Err(failed("failed")),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn a_tool_that_hangs_is_stopped() {
        let began = Instant::now();
        let answer = run("/bin/sleep", &["30"], Duration::from_millis(100));
        assert_eq!(
            answer,
            Err(Refused::Failed("/bin/sleep took too long".into()))
        );
        assert!(began.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn what_it_printed_comes_back_and_a_failure_does_not() {
        assert_eq!(
            run("/bin/echo", &["zoom"], Duration::from_secs(5)).unwrap(),
            "zoom\n"
        );
        assert!(run("/bin/ls", &["/no/such/place"], Duration::from_secs(5)).is_err());
    }
}
