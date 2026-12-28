//! `UNUserNotificationCenter`, with the two buttons a meeting's question has.

use std::sync::{Arc, OnceLock};

use block2::{DynBlock, RcBlock};
use context_desktop_bridge::calendar::Meeting;
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread};
use objc2_foundation::{ns_string, NSArray, NSBundle, NSError, NSSet, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotification, UNNotificationAction,
    UNNotificationActionOptions, UNNotificationCategory, UNNotificationCategoryOptions,
    UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
    UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};

use super::{calendar, window, JOIN, JOIN_AND_NOTES};
use crate::shell::Shell;

const WITH_CALL: &str = "meeting-with-call";
const WITHOUT_CALL: &str = "meeting";
/// In front of the meeting's id, so a press can say which meeting.
const MEETING_PREFIX: &str = "meeting:";

static SHELL: OnceLock<Arc<Shell>> = OnceLock::new();

define_class!(
    // SAFETY: NSObject has no rules for a subclass to break, and there is no Drop.
    #[unsafe(super(NSObject))]
    #[name = "ContextNotificationDelegate"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            // Shown even with the window in front: it is a question with a clock on it.
            done.call((UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::Sound,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            done: &DynBlock<dyn Fn()>,
        ) {
            let action = response.actionIdentifier().to_string();
            let request = response.notification().request().identifier().to_string();
            answered(&action, request.strip_prefix(MEETING_PREFIX));
            done.call(());
        }
    }
);

fn answered(action: &str, meeting: Option<&str>) {
    let Some(shell) = SHELL.get() else { return };
    match (action, meeting) {
        (JOIN_AND_NOTES, Some(id)) => calendar::join(shell, Some(id), true),
        (JOIN, Some(id)) => calendar::join(shell, Some(id), false),
        ("com.apple.UNNotificationDefaultActionIdentifier", _) => window::show(shell),
        _ => {}
    }
}

/// `None` outside an app bundle, where asking for the centre ends the process.
fn center() -> Option<Retained<UNUserNotificationCenter>> {
    NSBundle::mainBundle()
        .bundleIdentifier()
        .map(|_| UNUserNotificationCenter::currentNotificationCenter())
}

pub fn prepare(shell: &Arc<Shell>) {
    let Some(center) = center() else { return };
    let _ = SHELL.set(shell.clone());
    let delegate: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(), init] };
    center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    // The centre keeps a weak reference, and this one is for the whole run.
    std::mem::forget(delegate);

    let button = |id: &str, label: &str| {
        UNNotificationAction::actionWithIdentifier_title_options(
            &NSString::from_str(id),
            &NSString::from_str(label),
            UNNotificationActionOptions::empty(),
        )
    };
    let kind = |id: &str, buttons: &[Retained<UNNotificationAction>]| {
        UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
            &NSString::from_str(id),
            &NSArray::from_retained_slice(buttons),
            &NSArray::new(),
            UNNotificationCategoryOptions::empty(),
        )
    };
    center.setNotificationCategories(&NSSet::from_retained_slice(&[
        kind(
            WITH_CALL,
            &[
                button(JOIN_AND_NOTES, "Join and take notes"),
                button(JOIN, "Join only"),
            ],
        ),
        kind(WITHOUT_CALL, &[button(JOIN_AND_NOTES, "Take notes")]),
    ]));
}

/// The first one asks the person whether this app may show any.
pub fn show(title: &str, body: &str, meeting: Option<&Meeting>) {
    let Some(center) = center() else { return };
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(title));
    content.setBody(&NSString::from_str(body));
    content.setSound(Some(&UNNotificationSound::defaultSound()));
    let id = match meeting {
        Some(meeting) => {
            let kind = if meeting.conference_url.is_some() {
                WITH_CALL
            } else {
                WITHOUT_CALL
            };
            content.setCategoryIdentifier(&NSString::from_str(kind));
            NSString::from_str(&format!("{MEETING_PREFIX}{}", meeting.id))
        }
        None => ns_string!("context").retain_owned(),
    };
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&id, &content, None);
    let sender = center.clone();
    let allowed = RcBlock::new(move |yes: Bool, _why: *mut NSError| {
        if yes.as_bool() {
            sender.addNotificationRequest_withCompletionHandler(&request, None);
        }
    });
    center.requestAuthorizationWithOptions_completionHandler(
        UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
        &allowed,
    );
}

trait RetainOwned {
    fn retain_owned(&self) -> Retained<NSString>;
}

impl RetainOwned for NSString {
    fn retain_owned(&self) -> Retained<NSString> {
        NSString::from_str(&self.to_string())
    }
}
