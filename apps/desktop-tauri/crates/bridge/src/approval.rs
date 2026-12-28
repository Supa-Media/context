//! Approving this machine, inside the app's own window.
//!
//! Ported from `core/shell/approval.ts` and `core/shell/autoGrant.ts`.

use url::Url;

/// An authorize address the window may show, and the loopback address it ends at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApprovalTarget {
    pub authorize: Url,
    pub callback: Url,
}

fn is_loopback_v4(url: &Url) -> bool {
    url.host_str() == Some("127.0.0.1")
}

pub fn target_for(authorize: &Url) -> Option<ApprovalTarget> {
    let ok = authorize.scheme() == "https"
        || (authorize.scheme() == "http" && is_loopback_v4(authorize));
    if !ok {
        return None;
    }
    let redirect = authorize
        .query_pairs()
        .find(|(key, _)| key == "redirect_uri")
        .and_then(|(_, value)| Url::parse(&value).ok())?;
    let fits = redirect.scheme() == "http"
        && is_loopback_v4(&redirect)
        && redirect.port().is_some_and(|port| port > 0)
        && redirect.query().is_none()
        && redirect.fragment().is_none()
        && redirect.path().len() > 1;
    fits.then(|| ApprovalTarget {
        authorize: authorize.clone(),
        callback: redirect,
    })
}

/// Whether this is the loopback address of the connect in flight, and no other.
pub fn is_callback(target: &Url, callback: Option<&Url>) -> bool {
    callback.is_some_and(|expected| {
        is_loopback_v4(target)
            && target.origin() == expected.origin()
            && target.path() == expected.path()
    })
}

/// The request id the control plane parked, out of its redirect to the console's
/// consent page. The page answers it with the session it already has.
pub fn parked_request(location: &Url, live: &Url) -> Option<String> {
    if location.origin() != live.origin() || location.path() != "/authorize" {
        return None;
    }
    let (_, id) = location
        .query_pairs()
        .find(|(key, _)| key == "request_id")?;
    let fits = (16..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    fits.then(|| id.into_owned())
}

pub fn is_parking_redirect(status: u16) -> bool {
    matches!(status, 302 | 303 | 307)
}
