//! What `app://console` answers.
//!
//! The files of the console kept on this disk, for the document `launch` shows,
//! and the page that says there is no saved copy yet. Never a document of the
//! kept console: that one is shown at the console's own address or not at all.

use std::borrow::Cow;

use context_desktop_bridge::origin::{
    MIRROR_FAILURE_PATH, MIRROR_ORIGIN, MIRROR_ORIGIN_ON_WINDOWS,
};
use context_mirror::Mirror;
use tauri::http::{Request, Response, StatusCode};
use url::Url;

const FAILURE_PAGE: &str = include_str!("offline.html");
const FAILURE_POLICY: &str = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'";

pub fn failure_url() -> Url {
    let origin = if cfg!(windows) {
        MIRROR_ORIGIN_ON_WINDOWS
    } else {
        MIRROR_ORIGIN
    };
    Url::parse(&format!("{origin}{MIRROR_FAILURE_PATH}")).expect("a constant")
}

/// `live` is the console's address, for the way back.
pub fn serve(
    request: &Request<Vec<u8>>,
    live: &str,
    kept: Option<&Mirror>,
) -> Response<Cow<'static, [u8]>> {
    let uri = request.uri();
    if uri.path() != MIRROR_FAILURE_PATH {
        if let Some(file) = kept.and_then(|kept| kept_file(kept, &uri.to_string())) {
            return file;
        }
    }
    let ours = uri.host() == Some("console") && uri.path() == MIRROR_FAILURE_PATH;
    let (status, body) = if ours {
        (
            StatusCode::OK,
            FAILURE_PAGE.replace("{{live}}", &attribute(live)),
        )
    } else {
        (StatusCode::NOT_FOUND, String::new())
    };
    Response::builder()
        .status(status)
        .header("content-type", "text/html; charset=utf-8")
        .header("content-security-policy", FAILURE_POLICY)
        .header("cache-control", "no-store")
        .body(Cow::Owned(body.into_bytes()))
        .expect("constant headers")
}

fn kept_file(kept: &Mirror, address: &str) -> Option<Response<Cow<'static, [u8]>>> {
    let file = kept.respond(address, "*/*", "");
    if file.status != 200 || file.content_type.starts_with("text/html") {
        return None;
    }
    Response::builder()
        .header("content-type", file.content_type)
        .header("x-content-type-options", "nosniff")
        .header("cache-control", "no-store")
        .body(Cow::Owned(file.body))
        .ok()
}

fn attribute(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(uri: &str) -> StatusCode {
        serve(
            &Request::builder().uri(uri).body(Vec::new()).unwrap(),
            "https://context.lc/",
            None,
        )
        .status()
    }

    #[test]
    fn answers_one_page_and_nothing_else() {
        assert_eq!(status("app://console/__offline"), StatusCode::OK);
        assert_eq!(status("app://console/"), StatusCode::NOT_FOUND);
        assert_eq!(status("app://elsewhere/__offline"), StatusCode::NOT_FOUND);
        assert_eq!(
            status("app://console/__offline/../../etc/passwd"),
            StatusCode::NOT_FOUND
        );
    }
}
