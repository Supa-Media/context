//! The window's numbers. `packages/desktop-bridge/src/layout.ts` owns the ones
//! the page also reads; `tests/contract.rs` holds them equal.

pub const TRAFFIC_LIGHTS: (f64, f64) = (12.0, 16.0);
/// Below this the console draws its phone layout, which a desktop never shows.
pub const MIN_PAGE_WIDTH: f64 = 880.0;
pub const MIN_HEIGHT: f64 = 480.0;
pub const DEFAULT_SIZE: (f64, f64) = (1040.0, 760.0);
/// The console's own two grounds, painted before the page is.
pub const LIGHT_GROUND: (u8, u8, u8) = (0xFF, 0xFD, 0xF9);
pub const DARK_GROUND: (u8, u8, u8) = (0x10, 0x0F, 0x0E);

/// Zooming in makes a page pixel bigger, so the floor grows with it.
pub fn minimum_size(zoom: f64) -> (f64, f64) {
    let factor = if zoom.is_finite() && zoom > 0.0 {
        zoom
    } else {
        1.0
    };
    ((MIN_PAGE_WIDTH * factor).ceil(), MIN_HEIGHT)
}

/// Chromium's zoom levels, so a step here is the step people know.
pub fn zoom_factor(level: f64) -> f64 {
    1.2_f64.powf(level.clamp(-6.0, 6.0))
}
