//! Taking the system service away, and with `forget` everything it had, unless a workspace is still kept there.
use super::*;

/// `service uninstall --system`; with `forget`, the pairing and the program go too.
pub async fn uninstall(forget: bool) -> Result<()> {
    if !here() {
        println!("No system service was installed.");
        return Ok(());
    }
    need_root("removing the system service")?;
    // Read before the service's file goes. A half-done install has none.
    let said = service::system_person();
    let guessed = said.is_none();
    let person = said.or_else(|| std::env::var("SUDO_USER").ok());
    let server = service::system_is_server().unwrap_or(false);
    let kept = || {
        crate::host::still_here(&State {
            dir: places().state,
        })
    };
    if let Some(why) = kept().filter(|_| forget) {
        bail!("{why}");
    }
    service::stop_system()?;
    println!("Stopped the runner and removed the system service.");
    if !forget {
        return Ok(());
    }
    // A move may have finished before it stopped.
    if let Some(why) = kept() {
        bail!("{why} The service is off now: install it again first.");
    }
    let p = places();
    let person = person.and_then(|name| account::named(&name).ok().flatten());
    let forgotten = match person.filter(|who| who.uid != 0) {
        Some(who) if p.exe.exists() => forget_sessions(&p.exe, &who, server).await,
        _ => false,
    };
    // Whoever typed `sudo` need not be who the runs worked as (`--for`).
    if guessed || !forgotten {
        println!("Conversations kept for bots may be left in .context-machine, in the home folder of the account they worked in. Delete its folders codex-sessions and boxes too.");
    }
    if let Some(keeper) = account::named(p.account)? {
        if p.state.exists() && p.exe.exists() {
            let left = as_account(&p.exe, &keeper, Some(&p.state), &["leave"])
                .stdin(Stdio::null())
                .status()
                .await;
            if !left.is_ok_and(|s| s.success()) {
                println!("Remove this computer in Context too, under Computers.");
            }
        }
    }
    let _ = std::fs::remove_dir_all(&p.state);
    let _ = std::fs::remove_dir_all(&p.folder);
    Ok(())
}
