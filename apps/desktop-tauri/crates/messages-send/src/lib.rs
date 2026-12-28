//! Sends one text through Messages on the person's own Mac.
//!
//! The text goes out as the person, so nothing here decides that one should:
//! the gateway holds it until they say yes to that exact text and recipient,
//! and only then asks this Mac (`docs/decisions/communications/messages-send.md`).
//! What this crate holds to by itself, whatever it is asked:
//!
//! - **Off until turned on, on this Mac.** An unreadable settings file is off.
//! - **At most once.** A request's id is on disk before Messages is asked, and an
//!   id already there is answered, never sent again.
//! - **Never late.** A request past its `until` is refused, so one that waited
//!   while the Mac slept does not go out hours later.
//! - **Never a guess.** Messages accepts texts it cannot deliver, so the answer
//!   comes from the row Messages writes, or says it could not be confirmed.
//! - **Words are data.** The script is fixed; the address and text reach it as
//!   JSON on standard input, never as script source or a visible argument.
//!
//! No address and no word of a text is kept on disk or reaches an error.

mod library;
mod request;
mod script;
mod sender;
mod state;

use context_mac_link::{AskError, Ops};
use serde::Serialize;
use serde_json::Value;
use std::sync::Arc;

pub use request::{Refused, Request};
pub use script::{Messages, Osascript, ScriptError, Service};
pub use sender::{Answer, Checked, MessagesSend, Person, SentRow, State, Texts, Timing};
pub use state::Automation;

/// Whether a number can be texted from here, and who it is. Asked before the person is.
pub const CHECK_OP: &str = "texts.send_check";
/// One approved text.
pub const SEND_OP: &str = "texts.send";

/// The System Settings pane where control of Messages is granted.
pub const AUTOMATION_SETTINGS: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation";

/// Offers both ops on this Mac's line to its workspace. A refusal crosses as its code alone.
pub fn offer<T: Texts, M: Messages>(ops: Ops, send: Arc<MessagesSend<T, M>>) -> Ops {
    let check = send.clone();
    ops.on(CHECK_OP, move |args| {
        let check = check.clone();
        async move { answer(check.check(args).await) }
    })
    .on(SEND_OP, move |args| {
        let send = send.clone();
        async move { answer(send.send(args).await) }
    })
}

fn answer(given: Result<impl Serialize, Refused>) -> Result<Value, AskError> {
    let given = given.map_err(|refused| AskError::new(refused.code()))?;
    // Not `unavailable`: a text that went must never be told as one that did not.
    serde_json::to_value(given).map_err(|_| AskError::new("unreadable"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The words `apps/mcp/src/tools/sendText.js` reads.
    #[test]
    fn says_it_in_the_gateways_words() {
        for (given, said) in [
            (Answer::Delivered, "delivered"),
            (Answer::Sent, "sent"),
            (Answer::Unconfirmed, "unconfirmed"),
        ] {
            assert_eq!(answer(Ok(given)), Ok(json!(said)));
        }
        let ada = Checked {
            name: Some("Ada".into()),
            service: Service::Sms,
        };
        assert_eq!(
            answer(Ok(ada)),
            Ok(json!({ "name": "Ada", "service": "SMS" }))
        );
        assert_eq!(
            answer(Err::<Answer, _>(Refused::NotDelivered)),
            Err(AskError::new("not_delivered"))
        );
    }
}
