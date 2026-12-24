//! What a person sees with no network: the kept console with a line saying so, or a page saying there is none.

use crate::rules::{is_html, Pages};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use std::fmt::Write;

/// The line's element, and the marker that keeps it from being added twice.
pub const OFFLINE_NOTICE_ID: &str = "context-offline-notice";

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

/// Says this is a kept copy, what this computer has not sent yet, and how to go back to the real one.
fn notice(live_url: &str) -> String {
    let id = OFFLINE_NOTICE_ID;
    let href = escape(live_url);
    format!(
        r##"<div id="{id}" role="status"><span>Offline: this is the last copy of the console this computer loaded.</span><span id="{id}-queue"></span><a href="{href}">Try again</a></div><style>#{id}{{position:fixed;left:0;right:0;bottom:0;z-index:2147483647;display:flex;gap:12px;align-items:center;justify-content:center;padding:8px 12px;font:13px/1.4 system-ui,-apple-system,sans-serif;color:#EDE8E0;background:#201E1B;border-top:1px solid #2B2825}}#{id} a{{color:#8A9BF2}}</style><script>(function(){{var slot=document.getElementById("{id}-queue");var bridge=window.desktop;if(!slot||!bridge||!bridge.outbox)return;function show(status){{var n=status&&typeof status.pending==="number"?status.pending:0;slot.textContent=n===0?"No meetings are waiting to send.":n===1?"1 meeting update is waiting to send.":n+" meeting updates are waiting to send.";}}try{{Promise.resolve(bridge.outbox.status()).then(show).catch(function(){{}});}}catch(e){{}}try{{bridge.outbox.onChange(show);}}catch(e){{}}}})();</script>"##
    )
}

pub fn with_notice(html: &str, live_url: &str) -> String {
    if html.contains(OFFLINE_NOTICE_ID) {
        return html.to_owned();
    }
    let at = html.rfind("</body>").unwrap_or(html.len());
    format!("{}{}{}", &html[..at], notice(live_url), &html[at..])
}

/// For a first launch with no network. Needs no bridge and is given none.
pub fn failure_page(live_url: &str, reason: &str) -> String {
    let detail = if reason.is_empty() {
        String::new()
    } else {
        format!("<p><code>{}</code></p>", escape(reason))
    };
    format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><title>The console could not load</title><style>html,body{{height:100%}}body{{margin:0;display:flex;align-items:center;justify-content:center;background:#100F0E;color:#EDE8E0;font:14px/1.6 system-ui,-apple-system,sans-serif}}main{{max-width:34rem;padding:2rem}}h1{{font-size:1.15rem;margin:0 0 .75rem}}p{{margin:0 0 1rem;color:#A79F95}}a{{display:inline-block;padding:.5rem .9rem;border-radius:.5rem;background:#2B2825;color:#EDE8E0;text-decoration:none}}code{{color:#A79F95}}</style></head><body><main><h1>The console could not load</h1><p>This computer has no saved copy of the console yet, so there is nothing to show. Recording still works from the menu bar, and anything it records is kept here until the network is back.</p>{detail}<a href="{}">Try again</a></main></body></html>"#,
        escape(live_url)
    )
}

fn data_url(content_type: &str, body: &[u8]) -> String {
    // The type came from a header: nothing in it may end the attribute it is written into.
    let kind: String = content_type
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || "/+-.=;".contains(*c))
        .collect();
    format!("data:{kind};base64,{}", STANDARD.encode(body))
}

/// The document at `index` with every script, style and font it can ask for written into it.
///
/// As `data:` addresses rather than inline text, so no byte of a script is
/// changed and nothing inside one can end its tag. Code the page loads later,
/// by making a script element, is answered from a table by the first script.
pub fn self_contained(pages: &Pages, index: &str, live_url: &str) -> Option<String> {
    let (content_type, document) = pages.get(index)?;
    if !is_html(content_type) {
        return None;
    }
    let mut html = String::from_utf8_lossy(document).into_owned();
    let mut later = String::new();
    for (path, (kind, body)) in pages {
        if kind.contains("javascript") {
            let attribute = format!("src=\"{path}\"");
            if html.contains(&attribute) {
                html = html.replace(&attribute, &format!("src=\"{}\"", data_url(kind, body)));
            } else {
                let name = serde_json::to_string(path).ok()?.replace('<', "\\u003c");
                write!(later, "{name}:\"{}\",", data_url(kind, body)).ok()?;
            }
        } else if kind.starts_with("text/css") {
            let style = with_fonts(&String::from_utf8_lossy(body), pages);
            html = html.replace(
                &format!("href=\"{path}\""),
                &format!("href=\"{}\"", data_url(kind, style.as_bytes())),
            );
        }
    }
    let shim = format!("<script>{}</script>", later_scripts(&later));
    let at = html.find("<head>")? + "<head>".len();
    html.insert_str(at, &shim);
    Some(with_notice(&html, live_url))
}

/// Answers a script element made later from `table` (`"path":"address",…`), by watching what its `src` is set to.
fn later_scripts(table: &str) -> String {
    format!(
        r#"(function(){{var kept={{{table}}};var own=Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype,"src");Object.defineProperty(HTMLScriptElement.prototype,"src",{{configurable:true,enumerable:true,get:own.get,set:function(value){{var at=null;try{{var url=new URL(value,location.href);if(url.origin===location.origin)at=url.pathname+url.search;}}catch(e){{}}own.set.call(this,at!==null&&Object.prototype.hasOwnProperty.call(kept,at)?kept[at]:value);}}}});}})();"#
    )
}

fn preload(path: &str) -> String {
    format!("<link rel=\"preload\" href=\"{path}\"")
}

/// Whether the document asks for `path` before anything needs it.
pub fn preloads(html: &str, path: &str) -> bool {
    html.contains(&preload(path))
}

fn remove_tag(html: &mut String, opening: &str) {
    if let Some(at) = html.find(opening) {
        if let Some(length) = html[at..].find('>') {
            html.replace_range(at..=at + length, "");
        }
    }
}

/// Loads the hosted page instead, once, if a kept script will not load or nothing is drawn in ten seconds.
///
/// A copy that does not start must not be what every launch opens. Reloading
/// asks the network, because the live address is where this document is shown. With no network it stays: the hosted
/// page is not there either.
const GIVE_UP: &str = r#"(function(){var key="context.kept-copy-failed";var done=false;function hosted(){if(done||navigator.onLine===false)return;done=true;try{if(sessionStorage.getItem(key))return;sessionStorage.setItem(key,"1");}catch(e){return;}location.reload();}addEventListener("error",function(event){var from=event.target;if(from&&from.tagName==="SCRIPT"&&String(from.src).indexOf("app://")===0)hosted();},true);setTimeout(function(){var root=document.getElementById("root");if(!root||!root.firstElementChild)hosted();},10000);})();"#;

/// The part of the live document's policy that a tag can carry. The document shown from here has no headers of its own.
const POLICY: &str = r#"<meta http-equiv="Content-Security-Policy" content="object-src 'none'; base-uri 'self'; form-action 'self'">"#;

/// The document at `index`, for the live address, with its scripts read from `disk` and its styles written into it.
///
/// So are the fonts the document asks for early. WebKit will not draw until it
/// has them, and at the live address they wait for the console's service worker
/// to start. The rest stay there: a font from another origin needs that origin's
/// permission, and the web view already caches these. What only a browser wants,
/// the manifest and the tab's icon, is left out.
pub fn from_this_disk(pages: &Pages, index: &str, live: &str, disk: &str) -> Option<String> {
    let (content_type, document) = pages.get(index)?;
    if !is_html(content_type) {
        return None;
    }
    let mut html = String::from_utf8_lossy(document).into_owned();
    let early: Pages = pages
        .iter()
        .filter(|(path, (kind, _))| kind.contains("font") && preloads(&html, path))
        .map(|(path, font)| (path.clone(), font.clone()))
        .collect();
    for path in early.keys() {
        remove_tag(&mut html, &preload(path));
    }
    for tag in ["<link rel=\"manifest\"", "<link rel=\"icon\""] {
        remove_tag(&mut html, tag);
    }
    let mut later = String::new();
    for (path, (kind, body)) in pages {
        if kind.contains("javascript") {
            let named = format!("src=\"{path}\"");
            if html.contains(&named) {
                html = html.replace(&named, &format!("src=\"{disk}{}\"", escape(path)));
            } else {
                let name = serde_json::to_string(path).ok()?.replace('<', "\\u003c");
                let address = serde_json::to_string(&format!("{disk}{path}")).ok()?;
                write!(later, "{name}:{},", address.replace('<', "\\u003c")).ok()?;
            }
        } else if kind.starts_with("text/css") {
            let mut style = with_fonts(&String::from_utf8_lossy(body), &early);
            for open in ["url(\"", "url('", "url("] {
                style = style.replace(&format!("{open}/"), &format!("{open}{live}/"));
            }
            html = html.replace(
                &format!("href=\"{path}\""),
                &format!("href=\"{}\"", data_url(kind, style.as_bytes())),
            );
        }
    }
    let at = html.find("<head>")? + "<head>".len();
    let first = format!(
        "{POLICY}<script>{GIVE_UP}{}</script>",
        later_scripts(&later)
    );
    html.insert_str(at, &first);
    Some(html)
}

/// A style in a `data:` address has no folder to be relative to, so what it names goes inside it.
fn with_fonts(style: &str, pages: &Pages) -> String {
    let mut style = style.to_owned();
    for (path, (kind, body)) in pages {
        if kind.contains("font") && style.contains(path.as_str()) {
            let font = data_url(kind, body);
            for (open, close) in [("url(\"", "\")"), ("url('", "')"), ("url(", ")")] {
                style = style.replace(&format!("{open}{path}{close}"), &format!("url(\"{font}\")"));
            }
        }
    }
    style
}
