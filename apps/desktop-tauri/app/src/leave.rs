//! The last thing the app does.

/// End now, and run none of the C library's exit handlers.
///
/// `std::process::exit` runs them while the other threads still work. One of
/// them is AWS-LC's: it closes its random numbers for good, and a thread that
/// first asks for one after that aborts the process, so a request to the server
/// that began as the app quit became "Context quit unexpectedly". All that has
/// to be kept is on the disk before this is called.
///
/// Windows needs nothing else: `std::process::exit` is `ExitProcess` there,
/// which runs no `atexit` handler. A C `exit` would run AWS-LC's and abort, so
/// the test below holds on Windows too.
pub fn now(code: i32) -> ! {
    use std::io::Write;
    let _ = std::io::stdout().flush();
    let _ = std::io::stderr().flush();
    #[cfg(unix)]
    // SAFETY: `_exit` takes a number, touches no memory of ours and never returns.
    unsafe {
        libc::_exit(code)
    }
    #[cfg(not(unix))]
    std::process::exit(code)
}

#[cfg(all(test, any(unix, windows)))]
mod tests {
    const CHILD: &str = "CONTEXT_TEST_LEAVES";

    extern "C" fn handler() {
        // SAFETY: as above. The code says that the handler ran.
        unsafe { libc::_exit(99) }
    }

    /// Runs itself again as a process that has an exit handler and leaves.
    #[test]
    fn no_exit_handler_runs() {
        if std::env::var_os(CHILD).is_some() {
            // SAFETY: `handler` is a plain function that lives as long as the process.
            assert_eq!(unsafe { libc::atexit(handler) }, 0);
            super::now(7);
        }
        let child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "leave::tests::no_exit_handler_runs"])
            .env(CHILD, "1")
            .output()
            .unwrap();
        assert_eq!(child.status.code(), Some(7), "99 is the exit handler");
    }
}
