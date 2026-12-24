//! Apple's epoch: `message.date` is nanoseconds since 2001-01-01T00:00:00Z.

/// 2001-01-01T00:00:00.000Z in Unix milliseconds.
pub const APPLE_EPOCH_MS: i64 = 978_307_200_000;

/// Unix milliseconds of an Apple instant, or `None` for one before the epoch:
/// no real text has such a date, and a guess would misfile it.
pub fn unix_ms(apple_ns: i64) -> Option<i64> {
    (apple_ns >= 0).then(|| APPLE_EPOCH_MS + apple_ns / 1_000_000)
}

/// Apple nanoseconds of a Unix instant, never before the epoch.
pub fn apple_ns(unix_ms: i64) -> i64 {
    (unix_ms - APPLE_EPOCH_MS).max(0).saturating_mul(1_000_000)
}

/// `2026-10-21T17:12:00.000Z`, as `Date.prototype.toISOString` writes it.
pub fn iso(unix_ms: i64) -> String {
    let (days, ms) = (
        unix_ms.div_euclid(86_400_000),
        unix_ms.rem_euclid(86_400_000),
    );
    let (year, month, day) = civil(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

/// An Apple instant as an ISO string.
pub fn apple_iso(apple_ns: i64) -> Option<String> {
    unix_ms(apple_ns).map(iso)
}

/// Days since 1970-01-01 to a calendar date (Howard Hinnant's `civil_from_days`).
fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (
        yoe + era * 400 + i64::from(month <= 2),
        month,
        doy - (153 * mp + 2) / 5 + 1,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_instants() {
        for (ns, expected) in [
            (0, "2001-01-01T00:00:00.000Z"),
            (340_070_400_000_000_000, "2011-10-12T00:00:00.000Z"),
            (814_295_520_000_000_000, "2026-10-21T17:12:00.000Z"),
            (1_169_176_448_000_000_000, "2038-01-19T03:14:08.000Z"),
            (1_235_822_400_000_000_000, "2040-02-29T12:00:00.000Z"),
            (814_295_520_123_999_999, "2026-10-21T17:12:00.123Z"),
        ] {
            assert_eq!(apple_iso(ns).as_deref(), Some(expected));
        }
    }

    #[test]
    fn before_the_epoch_is_refused() {
        assert_eq!(apple_iso(-1), None);
        assert_eq!(apple_iso(i64::MIN), None);
    }

    #[test]
    fn the_far_end_does_not_overflow() {
        assert!(apple_iso(i64::MAX).unwrap().starts_with("2293-"));
        assert_eq!(apple_ns(i64::MAX), i64::MAX);
        assert_eq!(apple_ns(0), 0);
    }
}
