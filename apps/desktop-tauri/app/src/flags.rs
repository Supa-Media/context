//! What a launch was asked to do. The Electron app's flags, with the same names.

use std::path::PathBuf;

use context_desktop_bridge::origin;
use url::Url;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Smoke {
    /// Start, report, exit.
    Start,
    /// The same, after waiting for the console to load.
    Load,
}

#[derive(Debug, Clone)]
pub struct Flags {
    pub smoke: Option<Smoke>,
    /// Keep the credential in memory and ask nothing of this machine.
    pub fake: bool,
    pub data_dir: PathBuf,
    /// Set when `--user-data-dir` chose the folder: nothing may then be shared
    /// with the copy of the app the person uses.
    pub custom_data_dir: bool,
    pub live: Url,
    /// A `context://` link, which is how Linux hands one over.
    pub link: Option<Url>,
}

pub fn packaged() -> bool {
    !cfg!(debug_assertions)
}

impl Flags {
    pub fn read(
        args: impl Iterator<Item = String>,
        env: impl Fn(&str) -> Option<String>,
    ) -> Result<Self, String> {
        let mut smoke = None;
        let mut fake = false;
        let mut chosen = None;
        let mut link = None;
        for arg in args {
            match arg.as_str() {
                "--smoke" => smoke = smoke.or(Some(Smoke::Start)),
                "--smoke-load" => smoke = Some(Smoke::Load),
                "--fake-signals" => fake = true,
                _ => {
                    if let Some(dir) = arg.strip_prefix("--user-data-dir=") {
                        chosen = Some(PathBuf::from(dir));
                    } else if let Ok(url) = Url::parse(&arg) {
                        link = (url.scheme() == "context").then_some(url).or(link);
                    }
                }
            }
        }
        let live = origin::console_url(env("CONTEXT_DESKTOP_UI_URL").as_deref(), packaged())?;
        let custom_data_dir = chosen.is_some();
        let data_dir = match chosen {
            Some(dir) if dir.is_absolute() => dir,
            Some(_) => return Err("--user-data-dir must be a full path.".into()),
            // Not the Electron app's, which is `@context/desktop` and in older
            // builds `Context`. Two apps on one outbox would lose meetings, and
            // that app keeps working until this one replaces it.
            None => dirs::config_dir()
                .ok_or("this account has no folder for app data")?
                .join("lc.context.desktop"),
        };
        Ok(Self {
            smoke,
            fake,
            data_dir,
            custom_data_dir,
            live,
            link,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(args: &[&str], ui: Option<&str>) -> Result<Flags, String> {
        Flags::read(args.iter().map(|a| a.to_string()), |key| {
            (key == "CONTEXT_DESKTOP_UI_URL")
                .then(|| ui.map(str::to_owned))
                .flatten()
        })
    }

    #[test]
    fn reads_the_flags_the_release_step_passes() {
        let flags = read(
            &[
                "--smoke-load",
                "--smoke",
                "--fake-signals",
                "--user-data-dir=/tmp/x",
            ],
            Some("https://example.com/console"),
        )
        .unwrap();
        assert_eq!(flags.smoke, Some(Smoke::Load));
        assert!(flags.fake && flags.custom_data_dir);
        assert_eq!(flags.data_dir, PathBuf::from("/tmp/x"));
        assert_eq!(flags.live.as_str(), "https://example.com/console");
    }

    #[test]
    fn refuses_an_address_that_is_not_a_console() {
        assert!(read(&[], Some("http://example.com")).is_err());
        assert!(read(&["--user-data-dir=here"], None).is_err());
    }

    #[test]
    fn takes_only_our_own_kind_of_link() {
        let link = |arg: &str| read(&[arg], None).unwrap().link.map(String::from);
        assert_eq!(
            link("context://console/a").as_deref(),
            Some("context://console/a")
        );
        assert_eq!(link("https://context.lc"), None);
        assert_eq!(link("file:///etc/passwd"), None);
    }
}
