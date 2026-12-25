//! Whether a tool's processes are at work while it says nothing.
//!
//! A turn or a helper inside one long command (a build, a test run) is silent for minutes, and whoever watches it must
//! not take that for stuck. So its processes' processor time is read now and then: past a small share of one core
//! they are at work. The same reading the cloud runner takes of its helpers (`infra/bot-runner/src/threads.mjs`).

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

/// Past this share of one core a tool's processes are at work: well above a session waiting on its model.
const BUSY_SHARE: f64 = 0.05;
/// Two looks closer than this say too little.
const APART: Duration = Duration::from_secs(1);

#[derive(Clone, Copy, Debug, PartialEq)]
struct Process {
    parent: u32,
    group: u32,
    /// Processor time so far, in milliseconds.
    used: u64,
}
type Table = HashMap<u32, Process>;

#[derive(Default)]
pub struct Watch {
    /// The process groups the tool was seen using: it runs each command in one of its own, and a command whose parent
    /// is gone is still found by it.
    groups: HashSet<u32>,
    used: HashMap<u32, u64>,
    at: Option<Instant>,
}

impl Watch {
    /// Whether the tool started as `root` did real work since the last look. False on the first, and when the
    /// processes can't be read.
    pub async fn busy(&mut self, root: u32) -> bool {
        if self.at.is_some_and(|at| at.elapsed() < APART) {
            return false;
        }
        match processes().await {
            Some(table) => self.since(&table, root, Instant::now()),
            None => false,
        }
    }

    fn since(&mut self, table: &Table, root: u32, now: Instant) -> bool {
        let used: HashMap<u32, u64> = self
            .of(table, root)
            .into_iter()
            .map(|pid| (pid, table[&pid].used))
            .collect();
        let spent: u64 = used
            .iter()
            .map(|(pid, ms)| ms.saturating_sub(self.used.get(pid).copied().unwrap_or(0)))
            .sum();
        let passed = self
            .at
            .map(|at| now.saturating_duration_since(at).as_millis() as f64);
        self.used = used;
        self.at = Some(now);
        passed.is_some_and(|ms| ms > 0.0 && spent as f64 >= BUSY_SHARE * ms)
    }

    /// The tool, everything under it, and everything in a group it was seen using.
    fn of(&mut self, table: &Table, root: u32) -> HashSet<u32> {
        // A group with nothing left in it is forgotten: its number may be somebody else's next.
        let live: HashSet<u32> = table.values().map(|p| p.group).collect();
        self.groups.retain(|group| live.contains(group));
        let mut found = HashSet::new();
        if table.contains_key(&root) {
            found.insert(root);
        }
        loop {
            let before = (found.len(), self.groups.len());
            for (pid, p) in table {
                if found.contains(&p.parent) || self.groups.contains(&p.group) {
                    found.insert(*pid);
                }
            }
            self.groups.extend(found.iter().map(|pid| table[pid].group));
            if before == (found.len(), self.groups.len()) {
                return found;
            }
        }
    }
}

/// Every process now; None where they can't be read.
#[cfg(target_os = "linux")]
async fn processes() -> Option<Table> {
    // SAFETY: reads one number.
    let per_second = u64::try_from(unsafe { libc::sysconf(libc::_SC_CLK_TCK) })
        .ok()
        .filter(|n| *n > 0)?;
    let table = std::fs::read_dir("/proc")
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let pid = entry.file_name().to_str()?.parse().ok()?;
            let stat = std::fs::read_to_string(entry.path().join("stat")).ok()?;
            Some((pid, from_stat(&stat, per_second)?))
        })
        .collect();
    Some(table)
}

/// One `/proc/<pid>/stat`. The command's name may hold anything, so the fields are counted from its last parenthesis.
#[cfg(any(target_os = "linux", test))]
fn from_stat(stat: &str, per_second: u64) -> Option<Process> {
    let rest: Vec<&str> = stat[stat.rfind(')')? + 1..].split_whitespace().collect();
    let at = |i: usize| rest.get(i)?.parse::<u64>().ok();
    Some(Process {
        parent: at(1)? as u32,
        group: at(2)? as u32,
        used: (at(11)? + at(12)?) * 1000 / per_second,
    })
}

#[cfg(not(target_os = "linux"))]
async fn processes() -> Option<Table> {
    let ps = tokio::process::Command::new("/bin/ps")
        .args(["-A", "-o", "pid=,ppid=,pgid=,time="])
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    let output = tokio::time::timeout(Duration::from_secs(2), ps)
        .await
        .ok()?
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    Some(text.lines().filter_map(from_ps).collect())
}

/// One line of `ps -o pid=,ppid=,pgid=,time=`; the time is `[[days-]hours:]minutes:seconds[.hundredths]`.
#[cfg(any(not(target_os = "linux"), test))]
fn from_ps(line: &str) -> Option<(u32, Process)> {
    let mut words = line.split_whitespace();
    let mut id = || words.next()?.parse::<u32>().ok();
    let (pid, parent, group) = (id()?, id()?, id()?);
    let time = words.next()?;
    let (days, clock) = time.split_once('-').unwrap_or(("0", time));
    let seconds = clock.split(':').try_fold(0.0, |sum: f64, part| {
        Some(sum * 60.0 + part.parse::<f64>().ok()?)
    })?;
    let used = ((days.parse::<f64>().ok()? * 86_400.0 + seconds) * 1000.0).round() as u64;
    Some((
        pid,
        Process {
            parent,
            group,
            used,
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(rows: &[(u32, u32, u32, u64)]) -> Table {
        rows.iter()
            .map(|&(pid, parent, group, used)| {
                (
                    pid,
                    Process {
                        parent,
                        group,
                        used,
                    },
                )
            })
            .collect()
    }

    #[test]
    fn a_tool_is_at_work_when_anything_it_started_is() {
        let start = Instant::now();
        let later = |s| start + Duration::from_secs(s);
        let mut w = Watch::default();
        // The tool is 10; 20 is its command, in a group of its own; 99 is somebody else's.
        let first = table(&[(10, 1, 10, 500), (20, 10, 20, 0), (99, 1, 99, 0)]);
        assert!(!w.since(&first, 10, start), "nothing to compare with yet");
        // Waiting on its model: 1% of a core. Somebody else's work is not its.
        let quiet = table(&[(10, 1, 10, 800), (20, 10, 20, 0), (99, 1, 99, 30_000)]);
        assert!(!w.since(&quiet, 10, later(30)));
        // Its command works, though the tool does not.
        let build = table(&[(10, 1, 10, 800), (20, 10, 20, 9_000), (99, 1, 99, 30_000)]);
        assert!(w.since(&build, 10, later(60)));
        // The command's parent is gone, and what it left running is found by its group, with all under it.
        let orphan = table(&[(10, 1, 10, 800), (21, 1, 20, 0), (22, 21, 22, 9_000)]);
        assert!(w.since(&orphan, 10, later(90)));
        // Nobody left in those groups: the number is another program's next.
        assert!(!w.since(&table(&[(10, 1, 10, 800)]), 10, later(120)));
        let reused = table(&[(10, 1, 10, 800), (50, 1, 20, 90_000)]);
        assert!(!w.since(&reused, 10, later(150)));
        // The tool itself is gone.
        assert!(!w.since(&table(&[(99, 1, 99, 90_000)]), 10, later(180)));
    }

    #[test]
    fn both_systems_rows_are_read() {
        let stat = "42 (a) b (c) S 7 40 40 0 -1 4194304 1 2 3 4 150 50 0 0 20 0 1 0 1 1";
        let read = from_stat(stat, 100).unwrap();
        assert_eq!((read.parent, read.group, read.used), (7, 40, 2_000));
        assert_eq!(from_stat("42 (cut", 100), None);
        for (time, ms) in [
            ("0:01.50", 1_500),
            ("61:02.00", 3_662_000),
            ("01:00:01", 3_601_000),
            ("2-00:00:01", 172_801_000),
        ] {
            let (pid, p) = from_ps(&format!("  42     7    40 {time}")).unwrap();
            assert_eq!((pid, p.parent, p.group, p.used), (42, 7, 40, ms), "{time}");
        }
        assert_eq!(from_ps("PID PPID PGID TIME"), None);
    }
}
