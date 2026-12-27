//! How much work a server holds: by size, never by count.
//!
//! From 590 real runs (2026-12-24): nine in ten quick turns stayed under 1.8 GB,
//! and nine in ten of the largest helpers under 4.9. So a quick turn's box is
//! 2 GB and any other 6, which the kernel holds it to.
//!
//! Most use far less: over a day of ten bots, 41 tasks at once used 45 GB between
//! them and 67 used 61. So a box doesn't have its whole size kept for it. Each is
//! counted as `KEEPS_MB`, about twice what one uses, and long work starts only
//! while its whole size is really free and the system's share is too. Context
//! counts the same way before it sends a run; this is the computer's own count,
//! and the one that holds.

use crate::protocol::Assign;

const GB: u64 = 1024;

/// The memory kept for one box, whatever its size. Said in `hello`, so Context counts with the same number.
pub const KEEPS_MB: u64 = 2 * GB;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Size {
    /// A front door turn.
    Quick,
    /// A long thread or a helper.
    Long,
}

impl Size {
    /// The size Context names (`Assign.memoryMb`); the larger when it names none.
    pub fn of(a: &Assign) -> Size {
        match a.memory_mb {
            Some(mb) if mb <= Size::Quick.mb() => Size::Quick,
            _ => Size::Long,
        }
    }

    pub const fn mb(self) -> u64 {
        match self {
            Size::Quick => 2 * GB,
            Size::Long => 6 * GB,
        }
    }

    /// Processes and threads. A build has hundreds; a program that only makes more of itself stops here.
    pub fn processes(self) -> u32 {
        match self {
            Size::Quick => 1024,
            Size::Long => 4096,
        }
    }

    /// Which goes first if the server itself runs out: long work before a turn, and either before the runner.
    pub fn first_to_go(self) -> u32 {
        match self {
            Size::Quick => 300,
            Size::Long => 600,
        }
    }

    /// When every core is wanted, a turn somebody waits for goes first.
    pub fn cpu_shares(self) -> u32 {
        match self {
            Size::Quick => 4096,
            Size::Long => 1024,
        }
    }
}

/// What a server's memory is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Room {
    /// For boxes, after the system's own share.
    boxes: u64,
    /// Of that, only for quick turns.
    quick: u64,
    /// The system's own share.
    system: u64,
}

impl Room {
    pub fn of(memory_mb: u64) -> Room {
        // The kernel keeps a little of what was bought: 64 GB reads as 62.
        let total = memory_mb.div_ceil(4 * GB) * 4 * GB;
        let turns = (total / (16 * GB)).clamp(1, 8);
        let system = (8 * GB).min(total / 4);
        let boxes = total - system;
        Room {
            boxes,
            quick: (turns * KEEPS_MB).min(boxes),
            system,
        }
    }

    /// Whether one more box of `size` fits beside `running`, with `free_mb` really free now.
    pub fn fits(&self, running: &[Size], size: Size, free_mb: u64) -> bool {
        // A server too small for the sum of it all still does one thing at a time.
        if running.is_empty() {
            return true;
        }
        let long = running.iter().filter(|s| **s == Size::Long).count() as u64;
        let all = (running.len() as u64 + 1) * KEEPS_MB <= self.boxes;
        all && match size {
            Size::Quick => size.mb() <= free_mb,
            Size::Long => {
                (long + 1) * KEEPS_MB <= self.boxes.saturating_sub(self.quick)
                    && size.mb() + self.system <= free_mb
            }
        }
    }

    #[cfg(test)]
    /// The most boxes there could be at once, all of them quick.
    pub fn most(&self) -> u32 {
        (self.boxes / KEEPS_MB).max(1) as u32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fill(room: Room, size: Size, mut running: Vec<Size>) -> Vec<Size> {
        while room.fits(&running, size, u64::MAX) && running.len() < 500 {
            running.push(size);
        }
        running
    }

    #[test]
    fn a_server_holds_the_long_work_it_should_and_keeps_room_for_turns() {
        // What each size of server reports of itself, then long boxes, then the turns that still fit.
        for (reads, long, quick) in [
            (63_500, 24, 4),
            (127_800, 52, 8),
            (193_300, 84, 8),
            (257_600, 114, 8),
        ] {
            let room = Room::of(reads);
            let held = fill(room, Size::Long, vec![]);
            assert_eq!(held.len(), long, "{reads}");
            let both = fill(room, Size::Quick, held.clone());
            assert_eq!(both.len() - held.len(), quick, "{reads}");
            assert!(!room.fits(&both, Size::Quick, u64::MAX));
        }
    }

    #[test]
    fn quick_turns_may_fill_it_and_long_work_then_waits() {
        let room = Room::of(63_500);
        let turns = fill(room, Size::Quick, vec![]);
        assert_eq!(turns.len() as u32, room.most());
        assert!(!room.fits(&turns, Size::Long, u64::MAX));
    }

    #[test]
    fn memory_that_is_not_really_free_takes_nothing() {
        let room = Room::of(63_500);
        // Its own 6 GB and the 8 the system keeps.
        assert!(!room.fits(&[Size::Quick], Size::Long, 14_335));
        assert!(room.fits(&[Size::Quick], Size::Long, 14_336));
        assert!(room.fits(&[Size::Quick], Size::Quick, 2_048));
        assert!(!room.fits(&[Size::Quick], Size::Quick, 2_047));
    }

    #[test]
    fn a_small_computer_does_one_long_thing_at_a_time() {
        let room = Room::of(7_900);
        assert!(room.fits(&[], Size::Long, 1));
        assert!(!room.fits(&[Size::Long], Size::Long, 7_900));
        assert!(!room.fits(&[Size::Long], Size::Quick, 1_800));
    }
}
