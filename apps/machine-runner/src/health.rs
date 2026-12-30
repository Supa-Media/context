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
        "_".to_string()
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
    /// When the previous sample was taken, so the reported interval and deltas cover the real elapsed time.
    pub at_ms: u64,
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
    // Only compare counters when the previous sample is recent enough to be a real sampling interval:
    // after a reconnect or a flag-off gap the old counters would average over the whole gap.
    let (measured_interval_ms, previous) = match prior {
        Some(value) if now_ms >= value.at_ms => {
            let elapsed = now_ms - value.at_ms;
            if (1_000..=300_000).contains(&elapsed) {
                (elapsed, Some(value))
            } else {
                (sample_interval_ms.clamp(1_000, 300_000), None)
            }
        }
        _ => (sample_interval_ms.clamp(1_000, 300_000), None),
    };
    let prev_cpu = previous.and_then(|value| value.cpu);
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
                let comparable = previous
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
    (
        HealthV1 {
            sampled_at_ms: now_ms,
            sample_interval_ms: measured_interval_ms,
            cpu_percent: utilization,
            memory,
            root_disk: disk,
            processes: candidates,
        },
        HealthPrior {
            cpu,
            processes: next_processes,
            at_ms: now_ms,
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

    pub fn reset(&mut self) {
        self.prior = None;
        self.latest = None;
    }
}

#[cfg(test)]
mod tests;
