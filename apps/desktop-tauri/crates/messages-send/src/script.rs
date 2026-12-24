//! Messages, asked through AppleScript: the only door Apple gives an app to it.
//!
//! `osascript` runs as a child, so a hung Messages can be given up on without
//! holding up the app. macOS counts its request as this app's, and shows this
//! app's name when it asks the person.

use serde_json::json;
use std::future::Future;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

/// Messages can take a minute to answer its first request after it opens.
const PATIENCE: Duration = Duration::from_secs(90);

/// Reads the request from standard input into `theAddress`, `theText` and `theService`.
const READ: &str = r#"use AppleScript version "2.4"
use framework "Foundation"
use scripting additions
set theInput to current application's NSFileHandle's fileHandleWithStandardInput()'s readDataToEndOfFile()
set theRequest to current application's NSJSONSerialization's JSONObjectWithData:theInput options:0 |error|:(missing value)
if theRequest is missing value then error "unreadable request" number 9001
set theAddress to (theRequest's objectForKey:"to") as text
set theText to (theRequest's objectForKey:"text") as text
set theService to (theRequest's objectForKey:"service") as text
"#;

/// By address and account, never by a chat's id: the ids changed form in macOS 26, and a wrong one is accepted and lost.
const SEND: &str = r#"tell application "Messages"
	if theService is "SMS" then
		set theAccount to first account whose service type is SMS and enabled is true
	else
		set theAccount to first account whose service type is iMessage and enabled is true
	end if
	send theText to participant theAddress of theAccount
end tell
"#;

/// Asks nothing of anyone, and is what makes macOS ask the person to allow this app.
const PROBE: &str = r#"tell application "Messages" to return (count of (accounts whose service type is iMessage and enabled is true)) as text
"#;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
pub enum Service {
    #[serde(rename = "iMessage")]
    IMessage,
    /// Sent through the person's iPhone, as Messages does for a green conversation.
    #[serde(rename = "SMS")]
    Sms,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ScriptError {
    /// macOS did not let this app control Messages. Nothing went.
    NotAllowed,
    /// Messages has no such account or address. Nothing went.
    NoAccount,
    /// It failed or gave no answer, and may have gone.
    Unknown,
}

/// What this crate asks of Messages. [`Osascript`] is the real one; tests script theirs, so no test sends a text.
pub trait Messages: Send + Sync + 'static {
    fn send(
        &self,
        to: &str,
        text: &str,
        service: Service,
    ) -> impl Future<Output = Result<(), ScriptError>> + Send;
    /// Whether Messages can be controlled, and has an iMessage account signed in.
    fn probe(&self) -> impl Future<Output = Result<(), ScriptError>> + Send;
}

pub struct Osascript;

impl Messages for Osascript {
    async fn send(&self, to: &str, text: &str, service: Service) -> Result<(), ScriptError> {
        let request = json!({ "to": to, "text": text, "service": service });
        run(&format!("{READ}{SEND}"), &request.to_string())
            .await
            .map(drop)
    }

    async fn probe(&self) -> Result<(), ScriptError> {
        match run(PROBE, "").await?.trim() {
            "0" => Err(ScriptError::NoAccount),
            _ => Ok(()),
        }
    }
}

async fn run(script: &str, input: &str) -> Result<String, ScriptError> {
    let work = async {
        let mut child = Command::new("/usr/bin/osascript")
            .args(["-l", "AppleScript", "-e", script])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let mut stdin = child.stdin.take().expect("stdin is piped");
        stdin.write_all(input.as_bytes()).await?;
        drop(stdin);
        child.wait_with_output().await
    };
    match tokio::time::timeout(PATIENCE, work).await {
        Ok(Ok(done)) if done.status.success() => {
            Ok(String::from_utf8_lossy(&done.stdout).into_owned())
        }
        Ok(Ok(done)) => Err(meaning(&String::from_utf8_lossy(&done.stderr))),
        Ok(Err(_)) | Err(_) => Err(ScriptError::Unknown),
    }
}

/// `osascript` ends its complaint with the error's number: `… (-1743)`. Its words can hold the address, so they go no further.
fn meaning(complaint: &str) -> ScriptError {
    let number = complaint
        .trim_end()
        .strip_suffix(')')
        .and_then(|rest| rest.rsplit_once('('))
        .and_then(|(_, number)| number.parse::<i32>().ok());
    match number {
        // Not permitted, or permission not yet given.
        Some(-1743 | -1744) => ScriptError::NotAllowed,
        // No such object, or no object that matches.
        Some(-1728 | -1719) => ScriptError::NoAccount,
        _ => ScriptError::Unknown,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_error_number_and_nothing_else() {
        let says = |text: &str| meaning(text);
        assert_eq!(
            says("61:70: execution error: Not authorized to send Apple events to Messages. (-1743)\n"),
            ScriptError::NotAllowed
        );
        assert_eq!(
            says("execution error: Messages got an error: Can’t get account 1 whose … (-1719)"),
            ScriptError::NoAccount
        );
        // Timed out inside Messages: it may have gone.
        assert_eq!(says("AppleEvent timed out. (-1712)"), ScriptError::Unknown);
        assert_eq!(says("-1743 (words)"), ScriptError::Unknown);
        assert_eq!(says(""), ScriptError::Unknown);
    }

    /// On a Mac: awkward words reach the script unchanged. Messages is not in this script.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn words_reach_the_script_unchanged() {
        let text = "“Hi” \"there\" \\ 'it''s' 👩\u{200d}👩\u{200d}👧 é\n$(id) `id` & (do shell script \"id\")";
        let request = json!({ "to": "+15550100100", "text": text, "service": "iMessage" });
        let script = format!("{READ}return theAddress & \"|\" & theService & \"|\" & theText\n");
        assert_eq!(
            run(&script, &request.to_string()).await.unwrap(),
            format!("+15550100100|iMessage|{text}\n")
        );
    }

    /// On a Mac: the real scripts compile against this macOS's Messages. Compiling opens and sends nothing.
    #[cfg(target_os = "macos")]
    #[test]
    fn the_real_scripts_compile() {
        let folder = tempfile::tempdir().unwrap();
        for (name, script) in [("send", format!("{READ}{SEND}")), ("probe", PROBE.into())] {
            let made = std::process::Command::new("/usr/bin/osacompile")
                .arg("-o")
                .arg(folder.path().join(format!("{name}.scpt")))
                .args(["-e", &script])
                .output()
                .unwrap();
            let said = String::from_utf8_lossy(&made.stderr);
            assert!(made.status.success(), "{name}: {said}");
        }
    }
}
