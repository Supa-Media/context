use std::fmt;

pub type Result<T> = std::result::Result<T, Error>;

/// Why a store call failed. No variant carries a key, a path or note text: this is logged.
#[derive(Debug)]
pub enum Error {
    Sqlite(rusqlite::Error),
    Io(std::io::Error),
    /// The caller sent something this store does not hold.
    Invalid(&'static str),
    /// The Electron app's storage could not be read.
    Electron(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            // The code only: SQLite's own message can quote a statement.
            Error::Sqlite(e) => match e.sqlite_error_code() {
                Some(code) => write!(f, "storage failed: {code:?}"),
                None => write!(f, "storage failed"),
            },
            Error::Io(e) => write!(f, "storage failed: {}", e.kind()),
            Error::Invalid(what) => write!(f, "invalid request: {what}"),
            Error::Electron(why) => {
                write!(f, "the previous app's storage could not be read: {why}")
            }
        }
    }
}

impl std::error::Error for Error {}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Sqlite(e)
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Error::Io(e)
    }
}
