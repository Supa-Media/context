//! Runs the backup until there is nothing left to do, for `parity/run.mjs`:
//! `HOME=<made-up home> copy_all <gateway> <data folder>`. Prints the last status.

use context_messages::{Host, Library, MessagesBackup, Phase, Settings, Status, Tokens};

struct Script {
    gateway: String,
    videos: bool,
}

impl Tokens for Script {
    async fn token(&self) -> Option<String> {
        Some("token-1".to_owned())
    }
}

impl Host for Script {
    fn settings(&self) -> Settings {
        Settings {
            enabled: true,
            pictures: true,
            videos: self.videos,
        }
    }
    fn gateway(&self) -> Option<String> {
        Some(self.gateway.clone())
    }
    fn machine(&self) -> Option<String> {
        Some("Sams-Mac.local".to_owned())
    }
    fn status_changed(&self, _: &Status) {}
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut arguments = std::env::args().skip(1);
    let gateway = arguments.next().ok_or("which gateway?")?;
    let data = arguments.next().ok_or("which data folder?")?;
    let library = Library::of_this_person().ok_or("no home")?;
    let videos = std::env::var_os("VIDEOS").is_some();
    let backup = MessagesBackup::new(Script { gateway, videos }, library, data.as_ref())?;
    loop {
        backup.pass().await;
        if backup.status().backup.phase != Phase::Copying {
            break;
        }
    }
    println!("{}", serde_json::to_string(&backup.status())?);
    Ok(())
}
