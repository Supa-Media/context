use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use async_trait::async_trait;

use crate::oauth::Connector;
use crate::owner::Owner;
use crate::record::ConnectionRecord;
use crate::store::SecretStore;

/// A token with where it goes and whose it is, all read at one moment. Asked for
/// one by one, somebody else could connect in between.
#[derive(Clone)]
pub struct Credential {
    pub base_url: String,
    pub token: String,
    pub scope: String,
    pub owner: Owner,
}

/// What a crate that calls the gateway needs, and all of it.
#[async_trait]
pub trait TokenSource: Send + Sync + 'static {
    /// The gateway's origin, such as `https://mcp.context.lc`. `None` when this
    /// machine is not connected.
    fn base_url(&self) -> Option<String>;
    fn scope(&self) -> Option<String>;
    /// A token that is good now, renewed first when it has to be. `None` when
    /// there is none to be had now.
    ///
    /// `None` is final only when [`TokenSource::base_url`] is `None` too: this
    /// machine is then not connected, or was revoked. With an address, the
    /// renewal could not get through, so ask again later.
    async fn token(&self) -> Option<String>;
    /// [`TokenSource::token`] and whose it is. For anything that was saved
    /// before it is sent, because the person may have changed since.
    async fn credential(&self) -> Option<Credential>;
    /// Whose this machine's connection is, without asking anybody.
    fn owner(&self) -> Option<Owner>;
    /// The gateway answered 401 to this token: do not hand it out again.
    async fn refused(&self, token: &str);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Disconnected,
    Connected,
    /// The grant this machine had is gone, and somebody has to connect again.
    Revoked,
}

struct Held {
    record: Option<ConnectionRecord>,
    revoked: bool,
}

pub struct GatewayConnection {
    store: Arc<dyn SecretStore>,
    connector: Connector,
    held: RwLock<Held>,
    /// One renewal at a time: a refresh token is good once, and a second use of
    /// it looks like theft to the server.
    renewing: tokio::sync::Mutex<()>,
    changed: Box<dyn Fn() + Send + Sync>,
}

impl GatewayConnection {
    /// `changed` runs when the state moves without the person asking, which is
    /// when a renewal finds the grant gone.
    pub fn new(
        store: Arc<dyn SecretStore>,
        connector: Connector,
        changed: impl Fn() + Send + Sync + 'static,
    ) -> Self {
        Self {
            store,
            connector,
            held: RwLock::new(Held {
                record: None,
                revoked: false,
            }),
            renewing: tokio::sync::Mutex::new(()),
            changed: Box::new(changed),
        }
    }

    pub async fn load(&self) {
        let record = self
            .blocking(|store| store.read())
            .await
            .and_then(|raw| ConnectionRecord::parse(&raw));
        self.held.write().unwrap().record = record;
    }

    pub fn state(&self) -> State {
        let held = self.held.read().unwrap();
        match (held.revoked, &held.record) {
            (true, _) => State::Revoked,
            (false, Some(_)) => State::Connected,
            (false, None) => State::Disconnected,
        }
    }

    pub fn encrypted(&self) -> bool {
        self.store.encrypted()
    }

    pub async fn connect(&self, record: ConnectionRecord) -> Result<(), String> {
        let _one = self.renewing.lock().await;
        self.save(&record).await?;
        *self.held.write().unwrap() = Held {
            record: Some(record),
            revoked: false,
        };
        Ok(())
    }

    pub async fn disconnect(&self) {
        let _one = self.renewing.lock().await;
        self.forget(false).await;
    }

    /// [`Self::disconnect`], and the grant is given back too.
    pub async fn give_back(&self) {
        let _one = self.renewing.lock().await;
        if let Some(record) = self.record() {
            self.connector.revoke(&record).await;
        }
        self.forget(false).await;
    }

    async fn save(&self, record: &ConnectionRecord) -> Result<(), String> {
        let raw = serde_json::to_string(record).expect("a record is plain strings");
        self.blocking(move |store| store.write(&raw)).await
    }

    async fn forget(&self, revoked: bool) {
        *self.held.write().unwrap() = Held {
            record: None,
            revoked,
        };
        self.blocking(|store| store.clear()).await;
    }

    fn record(&self) -> Option<ConnectionRecord> {
        self.held.read().unwrap().record.clone()
    }

    fn good_token(&self) -> Option<String> {
        let held = self.held.read().unwrap();
        held.record.as_ref()?.good_token().map(str::to_owned)
    }

    /// The keychain can wait on a dialog, so it never runs on an async thread.
    async fn blocking<T: Send + 'static>(
        &self,
        run: impl FnOnce(&dyn SecretStore) -> T + Send + 'static,
    ) -> T {
        let store = self.store.clone();
        tokio::task::spawn_blocking(move || run(&*store))
            .await
            .expect("a keychain call does not panic")
    }
}

#[async_trait]
impl TokenSource for GatewayConnection {
    fn base_url(&self) -> Option<String> {
        self.record().map(|r| r.gateway_base_url)
    }

    fn scope(&self) -> Option<String> {
        self.record().map(|r| r.scope)
    }

    async fn token(&self) -> Option<String> {
        if let Some(token) = self.good_token() {
            return Some(token);
        }
        let _one = self.renewing.lock().await;
        // Somebody else may have renewed it while this waited.
        if let Some(token) = self.good_token() {
            return Some(token);
        }
        let record = self.record()?;
        match self.connector.refresh(&record).await {
            Ok(next) => {
                // Held even if the keychain refuses: the old refresh token is
                // already spent, so this one is all there is.
                let _ = self.save(&next).await;
                let token = next.access_token.clone();
                self.held.write().unwrap().record = Some(next);
                token
            }
            Err(error) if error.is_fatal() => {
                self.forget(true).await;
                (self.changed)();
                None
            }
            Err(_) => None,
        }
    }

    async fn credential(&self) -> Option<Credential> {
        self.token().await?;
        let held = self.held.read().unwrap();
        let record = held.record.as_ref()?;
        Some(Credential {
            base_url: record.gateway_base_url.clone(),
            token: record.good_token()?.to_owned(),
            scope: record.scope.clone(),
            owner: record.into(),
        })
    }

    fn owner(&self) -> Option<Owner> {
        self.held.read().unwrap().record.as_ref().map(Owner::from)
    }

    async fn refused(&self, token: &str) {
        let mut held = self.held.write().unwrap();
        if let Some(record) = held.record.as_mut() {
            if record.access_token.as_deref() == Some(token) {
                record.access_token = None;
                record.expires_at = 0;
            }
        }
    }
}

pub(crate) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}
