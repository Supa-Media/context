//! What the window is showing, and whether that page may be told anything.

use std::sync::Mutex;

use context_desktop_bridge::origin;
use serde_json::Value;
use tauri::ipc::Channel;
use url::Url;

#[derive(Default)]
struct Held {
    /// The page that last committed. A navigation that has only started does
    /// not count: the old page is still there.
    committed: Option<Url>,
    listener: Option<Channel<Value>>,
    generation: std::sync::Arc<()>,
    capture: Option<String>,
    dictation: Option<(String, Option<context_connection::Owner>)>,
    /// The two addresses open while a connect is in flight, and only then.
    authorize: Option<Url>,
    callback: Option<Url>,
    zoom_level: f64,
    loaded: bool,
    /// The blank page a launch from this disk starts on is up, or about to be.
    blank: bool,
}

pub struct Page {
    live: Url,
    held: Mutex<Held>,
}

impl Page {
    pub fn new(live: Url) -> Self {
        Self {
            live,
            held: Mutex::default(),
        }
    }

    /// Whether a navigation may start, in the window or in a frame inside it.
    pub fn may_navigate(&self, target: &Url) -> bool {
        let held = self.held.lock().unwrap();
        held.authorize.as_ref() == Some(target)
            || origin::may_navigate(target, &self.live, held.callback.as_ref())
    }

    /// The window is about to be built on a blank page. Allowed until the first real one.
    pub fn starts_blank(&self) {
        self.held.lock().unwrap().blank = true;
    }

    /// A page committed. `false` when the window may not show it.
    pub fn commit(&self, url: &Url) -> bool {
        let mut held = self.held.lock().unwrap();
        if std::mem::take(&mut held.blank) && url.as_str() == "about:blank" {
            held.blank = true;
            return true;
        }
        held.generation = Default::default();
        held.capture = None;
        held.dictation = None;
        held.committed = Some(url.clone());
        held.loaded = false;
        held.authorize.as_ref() == Some(url)
            || origin::is_console_page(url, &self.live, held.callback.as_ref())
    }

    pub fn finished(&self) {
        self.held.lock().unwrap().loaded = true;
    }

    pub fn current(&self) -> Option<Url> {
        self.held.lock().unwrap().committed.clone()
    }

    /// The page that is up is the live console, not a sign-in or the saved copy.
    pub fn is_console(&self) -> bool {
        let held = self.held.lock().unwrap();
        held.committed
            .as_ref()
            .is_some_and(|url| origin::origin_of(url) == origin::origin_of(&self.live))
    }

    /// The console itself is up, and its bridge has asked to be told things.
    pub fn console_is_up(&self) -> bool {
        let held = self.held.lock().unwrap();
        held.loaded
            && held.listener.is_some()
            && held
                .committed
                .as_ref()
                .is_some_and(|url| origin::origin_of(url) == origin::origin_of(&self.live))
    }

    pub fn listen(&self, listener: Channel<Value>) {
        let mut held = self.held.lock().unwrap();
        held.generation = Default::default();
        held.capture = None;
        held.dictation = None;
        held.listener = Some(listener);
    }

    /// The page to push to, when the page that is up may be told things. Called
    /// on the main thread, where commits are also seen, so a push is never
    /// decided for one page and delivered to the next.
    pub fn listener(&self) -> Option<Channel<Value>> {
        let held = self.held.lock().unwrap();
        let committed = held.committed.as_ref()?;
        origin::pinned_origin(committed, &self.live)?;
        held.listener.clone()
    }

    pub fn generation(&self) -> std::sync::Arc<()> {
        self.held.lock().unwrap().generation.clone()
    }

    pub fn bind_capture(&self, generation: &std::sync::Arc<()>, session: &str) {
        let mut held = self.held.lock().unwrap();
        if std::sync::Arc::ptr_eq(&held.generation, generation) {
            held.capture = Some(format!("{session}-"));
        }
    }

    pub fn owns_capture(&self, generation: &std::sync::Arc<()>, id: &str) -> bool {
        let held = self.held.lock().unwrap();
        std::sync::Arc::ptr_eq(&held.generation, generation)
            && held.capture.as_deref().and_then(|s| s.strip_suffix('-')) == Some(id)
    }

    pub fn bind_dictation(
        &self,
        generation: &std::sync::Arc<()>,
        id: &str,
        owner: &Option<context_connection::Owner>,
    ) {
        let mut held = self.held.lock().unwrap();
        if std::sync::Arc::ptr_eq(&held.generation, generation) {
            held.dictation = Some((id.to_owned(), owner.clone()));
        }
    }

    pub fn owns_dictation(
        &self,
        generation: &std::sync::Arc<()>,
        id: &str,
        owner: &Option<context_connection::Owner>,
    ) -> bool {
        let held = self.held.lock().unwrap();
        std::sync::Arc::ptr_eq(&held.generation, generation)
            && held
                .dictation
                .as_ref()
                .is_some_and(|(bound, original)| bound == id && same_registration(original, owner))
    }

    pub fn invalidate_capture(&self) {
        let mut held = self.held.lock().unwrap();
        held.generation = Default::default();
        held.capture = None;
        held.dictation = None;
    }

    pub fn segment_listener(&self, id: &str) -> Option<Channel<Value>> {
        let held = self.held.lock().unwrap();
        origin::pinned_origin(held.committed.as_ref()?, &self.live)?;
        if !id.starts_with(held.capture.as_deref()?) {
            return None;
        }
        held.listener.clone()
    }

    pub fn open_approval(&self, authorize: Url, callback: Url) {
        let mut held = self.held.lock().unwrap();
        held.authorize = Some(authorize);
        held.callback = Some(callback);
    }

    /// `true` when there was one to close.
    pub fn close_approval(&self) -> bool {
        let mut held = self.held.lock().unwrap();
        held.callback = None;
        held.authorize.take().is_some()
    }

    pub fn approval_is_open(&self) -> bool {
        self.held.lock().unwrap().authorize.is_some()
    }

    /// The window's page was let go. The next one starts from nothing, at the
    /// same zoom.
    pub fn gone(&self) {
        let mut held = self.held.lock().unwrap();
        *held = Held {
            zoom_level: held.zoom_level,
            ..Held::default()
        };
    }

    /// `None` is Actual Size. Answers the new zoom factor.
    pub fn zoom(&self, step: Option<f64>) -> f64 {
        let mut held = self.held.lock().unwrap();
        held.zoom_level = step.map_or(0.0, |step| (held.zoom_level + step).clamp(-6.0, 6.0));
        context_desktop_bridge::window::zoom_factor(held.zoom_level)
    }
}

pub fn same_registration(
    original: &Option<context_connection::Owner>,
    now: &Option<context_connection::Owner>,
) -> bool {
    original == now
        || matches!((original, now), (Some(first), Some(current)) if first.learned(current).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(raw: &str) -> Url {
        Url::parse(raw).unwrap()
    }

    fn heard() -> (Channel<Value>, std::sync::Arc<Mutex<u32>>) {
        let count = std::sync::Arc::new(Mutex::new(0));
        let seen = count.clone();
        let channel = Channel::new(move |_| {
            *seen.lock().unwrap() += 1;
            Ok(())
        });
        (channel, count)
    }

    #[test]
    fn a_page_on_another_site_is_sent_back_and_told_nothing() {
        let page = Page::new(url("https://context.lc/console"));
        page.listen(heard().0);
        assert!(page.listener().is_none(), "nothing has committed");
        assert!(page.commit(&url("https://context.lc/console/note")));
        assert!(page.listener().is_some());
        assert!(!page.commit(&url("https://evil.example/")));
        assert!(page.listener().is_none());
        assert!(!page.commit(&url("https://context.lc.evil.example/console")));
        assert!(page.listener().is_none());
    }

    #[test]
    fn a_new_listener_cannot_inherit_a_capture_even_when_start_is_in_flight() {
        let page = Page::new(url("https://context.lc/console"));
        assert!(page.commit(&url("https://context.lc/console")));
        page.listen(heard().0);
        let first = page.generation();
        page.bind_capture(&first, "rec_a");
        page.bind_dictation(&first, "rec_d", &None);
        assert!(page.owns_dictation(&first, "rec_d", &None));
        let owner = Some(context_connection::Owner::new(
            "gateway",
            "registration",
            None,
        ));
        assert!(!page.owns_dictation(&first, "rec_d", &owner));
        page.bind_dictation(&first, "rec_d", &owner);
        assert!(!page.owns_dictation(&first, "rec_d", &None));
        assert!(page.owns_dictation(&first, "rec_d", &owner));
        let enriched = Some(context_connection::Owner::new(
            "gateway",
            "registration",
            Some("a"),
        ));
        assert!(page.owns_dictation(&first, "rec_d", &enriched));
        page.bind_dictation(&first, "rec_d", &enriched);
        let other = Some(context_connection::Owner::new("gateway", "new", Some("a")));
        assert!(!page.owns_dictation(&first, "rec_d", &other));
        assert!(page.owns_capture(&first, "rec_a"));
        assert!(page.segment_listener("rec_a-mic-0-s000").is_some());
        assert!(page.segment_listener("rec_b-mic-0-s000").is_none());
        page.listen(heard().0);
        page.bind_capture(&first, "rec_a");
        assert!(page.segment_listener("rec_a-mic-0-s000").is_none());
        page.bind_dictation(&first, "rec_d", &None);
        assert!(!page.owns_dictation(&page.generation(), "rec_d", &None));
        assert!(!page.owns_capture(&page.generation(), "rec_a"));
        page.bind_capture(&page.generation(), "rec_b");
        page.invalidate_capture();
        assert!(page.segment_listener("rec_b-mic-0-s000").is_none());
    }

    #[test]
    fn a_blank_page_is_allowed_only_before_the_first_real_one() {
        let page = Page::new(url("https://context.lc/console"));
        page.listen(heard().0);
        assert!(!page.commit(&url("about:blank")), "nobody asked for one");
        page.starts_blank();
        assert!(page.commit(&url("about:blank")));
        assert!(page.listener().is_none());
        assert!(page.commit(&url("https://context.lc/console")));
        assert!(page.listener().is_some());
        assert!(!page.commit(&url("about:blank")));
        page.starts_blank();
        assert!(!page.commit(&url("https://evil.example/")));
    }

    #[test]
    fn the_failure_page_is_shown_and_told_nothing() {
        let page = Page::new(url("https://context.lc/console"));
        page.listen(heard().0);
        assert!(page.commit(&url("app://console/__offline")));
        assert!(page.listener().is_none());
    }

    #[test]
    fn an_approval_opens_two_addresses_and_closes_both() {
        let page = Page::new(url("https://context.lc/console"));
        let authorize = url("https://mcp.context.lc/oauth/authorize?state=a");
        let callback = url("http://127.0.0.1:4100/callback");
        assert!(!page.may_navigate(&authorize));
        page.open_approval(authorize.clone(), callback.clone());
        assert!(page.may_navigate(&authorize));
        assert!(!page.may_navigate(&url("https://mcp.context.lc/oauth/authorize?state=b")));
        assert!(page.commit(&url("http://127.0.0.1:4100/callback?code=x")));
        assert!(page.listener().is_none());
        assert!(!page.may_navigate(&url("http://127.0.0.1:4101/callback")));
        assert!(page.close_approval());
        assert!(!page.close_approval());
        assert!(!page.may_navigate(&authorize));
        assert!(!page.may_navigate(&callback));
    }
}
