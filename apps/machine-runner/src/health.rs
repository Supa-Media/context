//! Server health reporting (SUPA-316): timestamped, bounded, read-only host
//! readings for the runner's status. Nothing here reads command lines,
//! environments, credentials or process control; a measurement that cannot be
//! read is None, never zero.

use crate::protocol::{HealthMemory, HealthProcess, HealthRootDisk, HealthV1};
use std::collections::HashMap;

pub const HEALTH_SAMPLE_INTERVAL_MS: u64 = 30_000;
pub const HEALTH_MAX_PROCESSES: usize = 10;
/// Upper bound of `/proc` entries read in one sample, so a huge host stays bounded.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const PROC_SCAN_LIMIT: usize = 4096;

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CpuTimes {
    pub total: u64,
    pub idle: u64,
}

/// Parse the aggregate `cpu` line of `/proc/stat`; idle includes `iowait`.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_cpu_times(proc_stat: &str) -> Option<CpuTimes> {
    let line = proc_stat.lines().find(|line| line.starts_with("cpu "))?;
    let mut fields = line.split_whitespace();
    if fields.next()? != "cpu" {
        return None;
    }
    let nums: Vec<u64> = fields
        .take(8)
        .map(|field| field.parse::<u64>().ok())
        .collect::<Option<Vec<_>>>()?;
    if nums.len() < 4 {
        return None;
    }
    // user, nice, system, idle, iowait, irq, softirq, steal; guest times are already counted in user and nice.
    let total = nums.iter().copied().fold(0u64, u64::saturating_add);
    let idle = nums[3].saturating_add(nums.get(4).copied().unwrap_or(0));
    Some(CpuTimes { total, idle })
}

/// Machine-wide CPU utilization between two counter snapshots, 0..100. None on zero, reset or impossible counters.
pub fn cpu_utilization(prev: CpuTimes, cur: CpuTimes) -> Option<f64> {
    if cur.total <= prev.total || cur.idle < prev.idle {
        return None;
    }
    let total = cur.total - prev.total;
    let idle = cur.idle - prev.idle;
    if idle > total {
        return None;
    }
    Some(round2(100.0 * (total - idle) as f64 / total as f64).clamp(0.0, 100.0))
}

/// Memory readings from `/proc/meminfo`: total and available in MiB and used percent. Missing fields stay None.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn memory_health(text: &str) -> HealthMemory {
    let kb = |name: &str| {
        text.lines()
            .find(|line| line.starts_with(name))
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|value| value.parse::<u64>().ok())
    };
    let total_kb = kb("MemTotal:").filter(|total| *total > 0);
    let available_kb = kb("MemAvailable:").or_else(|| kb("MemFree:"));
    match (total_kb, available_kb) {
        (Some(total), Some(available)) => {
            let available = available.min(total);
            HealthMemory {
                total_mib: Some(total / 1024),
                available_mib: Some(available / 1024),
                used_percent: Some(round2(100.0 * (total - available) as f64 / total as f64)),
            }
        }
        (Some(total), None) => HealthMemory {
            total_mib: Some(total / 1024),
            available_mib: None,
            used_percent: None,
        },
        (None, available) => HealthMemory {
            total_mib: None,
            available_mib: available.map(|value| value / 1024),
            used_percent: None,
        },
    }
}

/// Root filesystem readings from total and available bytes; unavailable when read failed or total is zero.
pub fn disk_health_from_bytes(total: Option<u64>, available: Option<u64>) -> HealthRootDisk {
    match (total.filter(|value| *value > 0), available) {
        (Some(total), Some(available)) => {
            let available = available.min(total);
            HealthRootDisk {
                total_mib: Some(total / (1024 * 1024)),
                available_mib: Some(available / (1024 * 1024)),
                used_percent: Some(round2(100.0 * (total - available) as f64 / total as f64)),
            }
        }
        (Some(total), None) => HealthRootDisk {
            total_mib: Some(total / (1024 * 1024)),
            available_mib: None,
            used_percent: None,
        },
        (None, _) => HealthRootDisk {
            total_mib: None,
            available_mib: None,
            used_percent: None,
        },
    }
}

pub fn root_disk_health() -> HealthRootDisk {
    #[cfg(unix)]
    {
        let Some(path) = std::ffi::CString::new("/").ok() else {
            return disk_health_from_bytes(None, None);
        };
        // SAFETY: statvfs fills the struct it is given and reads only the NUL-terminated path.
        let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(path.as_ptr(), &mut s) } != 0 {
            return disk_health_from_bytes(None, None);
        }
        let total = (s.f_blocks as u64).saturating_mul(s.f_frsize as u64);
        let available = (s.f_bavail as u64).saturating_mul(s.f_frsize as u64);
        disk_health_from_bytes(Some(total), Some(available))
    }
    #[cfg(not(unix))]
    {
        disk_health_from_bytes(None, None)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcessSample {
    pub pid: u32,
    pub name: String,
    pub ticks: u64,
    pub rss_pages: u64,
    pub start_time: u64,
}

/// Parse one `/proc/<pid>/stat` line. Only pid, short name, CPU ticks, RSS and start time are read.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_process_stat(text: &str) -> Option<ProcessSample> {
    let open = text.find('(')?;
    let close = text.rfind(')')?;
    if close <= open {
        return None;
    }
    let pid: u32 = text[..open].trim().parse().ok()?;
    if pid == 0 {
        return None;
    }
    let name = sanitize_process_name(&text[open + 1..close]);
    let rest: Vec<&str> = text[close + 1..].split_whitespace().collect();
    // rest[0] is field 3 (state). utime=14 -> rest[11], stime=15 -> rest[12], starttime=22 -> rest[19],
    // rss=24 -> rest[21].
    if rest.len() <= 21 {
        return None;
    }
    let utime: u64 = rest[11].parse().ok()?;
    let stime: u64 = rest[12].parse().ok()?;
    let start_time: u64 = rest[19].parse().ok()?;
    let rss_pages: u64 = rest[21].parse::<i64>().ok()?.max(0) as u64;
    Some(ProcessSample {
        pid,
        name,
        ticks: utime.saturating_add(stime),
        rss_pages,
        start_time,
    })
}

/// A short, bounded process name: letters, digits, dot, underscore, plus and hyphen only.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn sanitize_process_name(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+') {
                c
            } else {
                '_'
            }
        })
        .take(32)
        .collect();
    if cleaned.is_empty() {
        "?".to_string()
    } else {
        cleaned
    }
}

#[cfg(unix)]
fn page_size_bytes() -> u64 {
    // SAFETY: sysconf reads the page size; a non-positive answer falls back to the usual 4096.
    let value = unsafe { libc::sysconf(libc::_SC_PAGESIZE) };
    if value > 0 {
        value as u64
    } else {
        4096
    }
}

#[cfg(not(unix))]
fn page_size_bytes() -> u64 {
    4096
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn read_proc_processes() -> Option<Vec<ProcessSample>> {
    #[cfg(target_os = "linux")]
    {
        let entries = std::fs::read_dir("/proc").ok()?;
        let mut out = Vec::new();
        for entry in entries.flatten().take(PROC_SCAN_LIMIT) {
            let name = entry.file_name();
            let pid = name.to_string_lossy();
            if pid.is_empty() || !pid.bytes().all(|byte| byte.is_ascii_digit()) {
                continue;
            }
            if let Ok(text) = std::fs::read_to_string(entry.path().join("stat")) {
                if let Some(process) = parse_process_stat(&text) {
                    out.push(process);
                }
            }
        }
        Some(out)
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

/// Raw inputs of one health sample, so the calculations can be tested on deterministic fixtures.
#[derive(Debug, Clone)]
pub struct HealthRaw {
    pub cpu: Option<CpuTimes>,
    pub memory: HealthMemory,
    pub disk: HealthRootDisk,
    pub processes: Option<Vec<ProcessSample>>,
    pub sample_interval_ms: u64,
    pub page_size: u64,
}

#[derive(Debug, Clone)]
pub struct HealthPrior {
    pub cpu: Option<CpuTimes>,
    /// pid -> (start time, CPU ticks): a changed start time is a reused pid and is never compared.
    pub processes: HashMap<u32, (u64, u64)>,
}

/// Build one `HealthV1` from a fresh raw sample and the previous sample. Pure, so tests feed fixtures.
pub fn health_sample(
    now_ms: u64,
    raw: HealthRaw,
    prior: Option<&HealthPrior>,
) -> (HealthV1, HealthPrior) {
    let HealthRaw {
        cpu,
        memory,
        disk,
        processes,
        sample_interval_ms,
        page_size,
    } = raw;
    let prev_cpu = prior.and_then(|value| value.cpu);
    let utilization = match (prev_cpu, cpu) {
        (Some(prev), Some(cur)) => cpu_utilization(prev, cur),
        _ => None,
    };
    let machine_ticks = match (prev_cpu, cpu) {
        (Some(prev), Some(cur)) if cur.total > prev.total => Some(cur.total - prev.total),
        _ => None,
    };
    let next_processes: HashMap<u32, (u64, u64)> = processes
        .as_ref()
        .map(|list| {
            list.iter()
                .map(|process| (process.pid, (process.start_time, process.ticks)))
                .collect()
        })
        .unwrap_or_default();
    let candidates = processes.map(|list| {
        let mut rows: Vec<HealthProcess> = list
            .into_iter()
            .map(|process| {
                let comparable = prior
                    .and_then(|value| value.processes.get(&process.pid).copied())
                    .filter(|(start, _)| *start == process.start_time);
                let cpu_percent = match (comparable, machine_ticks) {
                    (Some((_, prev_ticks)), Some(total)) if total > 0 => {
                        let delta = process.ticks.saturating_sub(prev_ticks);
                        Some(round2(
                            (100.0 * delta as f64 / total as f64).clamp(0.0, 100.0),
                        ))
                    }
                    _ => None,
                };
                let rss_mib = if page_size == 0 {
                    None
                } else {
                    Some(process.rss_pages.saturating_mul(page_size) / (1024 * 1024))
                };
                HealthProcess {
                    pid: process.pid,
                    name: process.name,
                    cpu_percent,
                    rss_mib,
                }
            })
            .collect();
        rows.sort_by(|a, b| {
            match (a.cpu_percent, b.cpu_percent) {
                (Some(x), Some(y)) => y.partial_cmp(&x).unwrap_or(std::cmp::Ordering::Equal),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => std::cmp::Ordering::Equal,
            }
            .then_with(|| match (a.rss_mib, b.rss_mib) {
                (Some(x), Some(y)) => y.cmp(&x),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => std::cmp::Ordering::Equal,
            })
            .then_with(|| a.pid.cmp(&b.pid))
        });
        rows.truncate(HEALTH_MAX_PROCESSES);
        rows
    });
    let sample_interval_ms = sample_interval_ms.clamp(1_000, 300_000);
    (
        HealthV1 {
            sampled_at_ms: now_ms,
            sample_interval_ms,
            cpu_percent: utilization,
            memory,
            root_disk: disk,
            processes: candidates,
        },
        HealthPrior {
            cpu,
            processes: next_processes,
        },
    )
}

pub fn read_health_raw() -> HealthRaw {
    let empty_memory = HealthMemory {
        total_mib: None,
        available_mib: None,
        used_percent: None,
    };
    #[cfg(target_os = "linux")]
    {
        let cpu = std::fs::read_to_string("/proc/stat")
            .ok()
            .and_then(|text| parse_cpu_times(&text));
        let memory = std::fs::read_to_string("/proc/meminfo")
            .map(|text| memory_health(&text))
            .unwrap_or(empty_memory);
        HealthRaw {
            cpu,
            memory,
            disk: root_disk_health(),
            processes: read_proc_processes(),
            sample_interval_ms: HEALTH_SAMPLE_INTERVAL_MS,
            page_size: page_size_bytes(),
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        HealthRaw {
            cpu: None,
            memory: empty_memory,
            disk: root_disk_health(),
            processes: None,
            sample_interval_ms: HEALTH_SAMPLE_INTERVAL_MS,
            page_size: page_size_bytes(),
        }
    }
}

/// Keeps the previous sample and the latest `HealthV1`; sample every 30 seconds while enabled.
#[derive(Debug, Default)]
pub struct HealthSampler {
    prior: Option<HealthPrior>,
    latest: Option<HealthV1>,
}

impl HealthSampler {
    pub fn latest(&self) -> Option<HealthV1> {
        self.latest.clone()
    }

    pub fn sample(&mut self, now_ms: u64) -> HealthV1 {
        let (sample, prior) = health_sample(now_ms, read_health_raw(), self.prior.as_ref());
        self.prior = Some(prior);
        self.latest = Some(sample.clone());
        sample
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stat_line(
        pid: u32,
        comm: &str,
        utime: u64,
        stime: u64,
        start: u64,
        rss_pages: u64,
    ) -> String {
        format!("{pid} ({comm}) S 1 1 1 0 0 0 0 0 0 0 {utime} {stime} 0 0 20 0 1 0 {start} 1000 {rss_pages}\n")
    }

    fn sample_proc(
        pid: u32,
        name: &str,
        ticks: u64,
        start_time: u64,
        rss_pages: u64,
    ) -> ProcessSample {
        ProcessSample {
            pid,
            name: name.to_string(),
            ticks,
            rss_pages,
            start_time,
        }
    }

    fn empty_health_raw() -> HealthRaw {
        HealthRaw {
            cpu: None,
            memory: HealthMemory {
                total_mib: None,
                available_mib: None,
                used_percent: None,
            },
            disk: disk_health_from_bytes(None, None),
            processes: None,
            sample_interval_ms: HEALTH_SAMPLE_INTERVAL_MS,
            page_size: 4096,
        }
    }

    #[test]
    fn cpu_counters_and_utilization() {
        let a =
            parse_cpu_times("cpu  100 0 50 850 0 0 0 0 0 0\ncpu0 50 0 25 425 0 0 0 0\n").unwrap();
        assert_eq!(
            a,
            CpuTimes {
                total: 1000,
                idle: 850
            }
        );
        let b = parse_cpu_times("cpu 110 0 60 930 0 0 0 0\n").unwrap();
        assert_eq!(cpu_utilization(a, b), Some(20.0));
        assert_eq!(cpu_utilization(a, a), None, "zero delta is unavailable");
        assert_eq!(
            cpu_utilization(b, a),
            None,
            "reset counters are unavailable"
        );
        assert_eq!(parse_cpu_times("cpu 1 2 3"), None);
        assert_eq!(parse_cpu_times("intr 1 2"), None);
        assert_eq!(parse_cpu_times(""), None);
        // iowait counts as idle; every core's busy tick counts as busy.
        let c = parse_cpu_times("cpu 0 0 0 90 10 0 0 0\n").unwrap();
        let d = parse_cpu_times("cpu 10 0 0 90 10 0 0 0\n").unwrap();
        assert_eq!(cpu_utilization(c, d), Some(100.0));
    }

    #[test]
    fn health_memory_conversion_and_missing_fields() {
        let full = memory_health("MemTotal:       8192000 kB\nMemAvailable:   4096000 kB\n");
        assert_eq!(full.total_mib, Some(8000));
        assert_eq!(full.available_mib, Some(4000));
        assert_eq!(full.used_percent, Some(50.0));
        let fallback = memory_health("MemTotal: 4096000 kB\nMemFree: 1024000 kB\n");
        assert_eq!(
            (
                fallback.total_mib,
                fallback.available_mib,
                fallback.used_percent
            ),
            (Some(4000), Some(1000), Some(75.0))
        );
        let missing = memory_health("MemTotal: 4096000 kB\n");
        assert_eq!(
            (
                missing.total_mib,
                missing.available_mib,
                missing.used_percent
            ),
            (Some(4000), None, None)
        );
        let none = memory_health("garbage");
        assert_eq!(
            (none.total_mib, none.available_mib, none.used_percent),
            (None, None, None)
        );
        let zero = memory_health("MemTotal: 0 kB\nMemAvailable: 0 kB\n");
        assert_eq!(
            (zero.total_mib, zero.available_mib, zero.used_percent),
            (None, Some(0), None)
        );
    }

    #[test]
    fn health_disk_arithmetic_and_failure() {
        let ok = disk_health_from_bytes(
            Some(50u64 * 1024 * 1024 * 1024),
            Some(10u64 * 1024 * 1024 * 1024),
        );
        assert_eq!(
            (ok.total_mib, ok.available_mib, ok.used_percent),
            (Some(51200), Some(10240), Some(80.0))
        );
        let full = disk_health_from_bytes(Some(10 * 1024 * 1024), Some(0));
        assert_eq!(full.used_percent, Some(100.0));
        let failed = disk_health_from_bytes(None, None);
        assert_eq!(
            (failed.total_mib, failed.available_mib, failed.used_percent),
            (None, None, None)
        );
        assert_eq!(disk_health_from_bytes(Some(0), Some(0)).total_mib, None);
        let over = disk_health_from_bytes(Some(1024 * 1024), Some(9999 * 1024 * 1024));
        assert_eq!(
            (over.used_percent, over.available_mib),
            (Some(0.0), Some(1))
        );
    }

    #[test]
    fn process_stat_parses_name_and_sanitizes() {
        let parsed = parse_process_stat(&stat_line(1234, "Web Content", 10, 5, 99, 256)).unwrap();
        assert_eq!(parsed.pid, 1234);
        assert_eq!(parsed.name, "Web_Content");
        assert_eq!(parsed.ticks, 15);
        assert_eq!(parsed.rss_pages, 256);
        assert_eq!(parsed.start_time, 99);
        let paren = parse_process_stat(&stat_line(7, "a(b)c", 1, 1, 1, 0)).unwrap();
        assert_eq!(paren.name, "a_b_c");
        assert_eq!(sanitize_process_name("a/b c"), "a_b_c");
        assert_eq!(sanitize_process_name(""), "?");
        assert_eq!(sanitize_process_name(&"x".repeat(40)).len(), 32);
        assert_eq!(parse_process_stat("bad"), None);
        assert_eq!(
            parse_process_stat("0 (zero) S 1 1 1 0 0 0 0 0 0 0 1 1 0 0 20 0 1 0 1 1000 0\n"),
            None
        );
        assert_eq!(parse_process_stat("1234 (x) S 1 2"), None);
    }

    #[test]
    fn health_sample_ranks_processes_and_detects_pid_reuse() {
        let prior = HealthPrior {
            cpu: Some(CpuTimes {
                total: 1000,
                idle: 500,
            }),
            processes: HashMap::from([
                (1, (10u64, 10u64)),
                (2, (20, 20)),
                (3, (30, 30)),
                (4, (40, 0)),
            ]),
        };
        let mut raw = empty_health_raw();
        raw.cpu = Some(CpuTimes {
            total: 2000,
            idle: 1200,
        });
        raw.memory = HealthMemory {
            total_mib: Some(8000),
            available_mib: Some(4000),
            used_percent: Some(50.0),
        };
        raw.disk = disk_health_from_bytes(Some(1024 * 1024 * 1024), Some(512 * 1024 * 1024));
        raw.processes = Some(vec![
            sample_proc(1, "alpha", 60, 10, 256),  // delta 50 -> 5%
            sample_proc(2, "beta", 220, 20, 512),  // delta 200 -> 20%
            sample_proc(3, "gamma", 80, 31, 768),  // pid reused -> cpu unavailable
            sample_proc(4, "delta", 100, 40, 256), // delta 100 -> 10%
            sample_proc(5, "new", 999, 55, 256),   // no previous sample -> unavailable
        ]);
        let (sample, next) = health_sample(1_793_772_000_000, raw, Some(&prior));
        assert_eq!(sample.sampled_at_ms, 1_793_772_000_000);
        assert_eq!(sample.sample_interval_ms, 30_000);
        assert_eq!(sample.cpu_percent, Some(30.0));
        let rows = sample.processes.unwrap();
        assert_eq!(
            rows.iter()
                .map(|row| (row.pid, row.cpu_percent, row.rss_mib))
                .collect::<Vec<_>>(),
            vec![
                (2, Some(20.0), Some(2)),
                (4, Some(10.0), Some(1)),
                (1, Some(5.0), Some(1)),
                (3, None, Some(3)),
                (5, None, Some(1)),
            ]
        );
        assert_eq!(next.processes.get(&3), Some(&(31, 80)));
    }

    #[test]
    fn health_sample_ties_and_bounds() {
        let prior = HealthPrior {
            cpu: Some(CpuTimes {
                total: 100,
                idle: 50,
            }),
            processes: HashMap::from([(7, (70, 0)), (6, (60, 0))]),
        };
        let mut raw = empty_health_raw();
        raw.cpu = Some(CpuTimes {
            total: 200,
            idle: 100,
        });
        raw.processes = Some(vec![
            sample_proc(7, "seven", 10, 70, 256),
            sample_proc(6, "six", 10, 60, 256),
        ]);
        let (sample, _) = health_sample(10, raw, Some(&prior));
        assert_eq!(
            sample
                .processes
                .unwrap()
                .iter()
                .map(|row| row.pid)
                .collect::<Vec<_>>(),
            vec![6, 7],
            "equal CPU and memory rank by pid"
        );

        let mut raw = empty_health_raw();
        raw.processes = Some(
            (10..22)
                .map(|pid| sample_proc(pid, "worker", 1, 1, 256))
                .collect(),
        );
        let (sample, _) = health_sample(10, raw, None);
        let pids: Vec<u32> = sample
            .processes
            .unwrap()
            .iter()
            .map(|row| row.pid)
            .collect();
        assert_eq!(
            pids,
            (10..20).collect::<Vec<_>>(),
            "bounded to ten, deterministic tie order"
        );
    }

    #[test]
    fn health_sample_keeps_unavailable_readings_none() {
        let (sample, _) = health_sample(10, empty_health_raw(), None);
        assert_eq!(sample.cpu_percent, None);
        assert_eq!(sample.memory.used_percent, None);
        assert_eq!(sample.root_disk.total_mib, None);
        assert_eq!(sample.processes, None);
    }
}
