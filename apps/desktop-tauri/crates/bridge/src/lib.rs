//! `window.desktop`, on the side that answers it.
//!
//! `packages/desktop-bridge/src/contract.ts` is the contract and has one author.
//! This crate is its Rust reading: the same channel names, the same payloads,
//! and one trait per area of native work. `tests/contract.rs` reads the
//! TypeScript file and fails when the two disagree.
//!
//! There is no Tauri here. The app hands [`Host::handle`] a channel name and a
//! payload that a page chose, after [`origin::is_bridge_sender`] has said the
//! page may ask. A capture, Messages or machine crate implements its trait from
//! [`services`] and is plugged in at `app/src/services.rs`.

pub mod approval;
pub mod calendar;
pub mod channels;
pub mod events;
pub mod host;
pub mod origin;
pub mod services;
pub mod tray;
pub mod types;
pub mod window;

pub use events::{BridgeEvent, EventSink};
pub use host::Host;
pub use services::Services;

/// The contract's shape, not the app's version. Equal to `BRIDGE_VERSION` in `contract.ts`.
pub const BRIDGE_VERSION: u32 = 12;
