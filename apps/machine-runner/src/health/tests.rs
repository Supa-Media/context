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
    assert_eq!(sanitize_process_name(""), "_");
    let empty = parse_process_stat(&stat_line(8, "", 1, 1, 1, 0)).unwrap();
    assert_eq!(empty.name, "_");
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
        at_ms: 1_793_771_970_000,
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
        at_ms: 970_000,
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
    let (sample, _) = health_sample(1_000_000, raw, Some(&prior));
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

#[test]
fn health_sample_reports_real_interval_and_resets_after_gap() {
    let prior = HealthPrior {
        cpu: Some(CpuTimes {
            total: 1000,
            idle: 500,
        }),
        processes: HashMap::from([(1, (10u64, 10u64))]),
        at_ms: 940_000,
    };
    let mut raw = empty_health_raw();
    raw.cpu = Some(CpuTimes {
        total: 2000,
        idle: 1200,
    });
    raw.processes = Some(vec![sample_proc(1, "alpha", 210, 10, 256)]);
    let (sample, next) = health_sample(1_000_000, raw, Some(&prior));
    assert_eq!(sample.sample_interval_ms, 60_000);
    assert_eq!(sample.cpu_percent, Some(30.0));
    assert_eq!(sample.processes.unwrap()[0].cpu_percent, Some(20.0));
    assert_eq!(next.at_ms, 1_000_000);

    let stale = HealthPrior {
        at_ms: 1_000_000 - 300_001,
        ..prior
    };
    let mut raw = empty_health_raw();
    raw.cpu = Some(CpuTimes {
        total: 2000,
        idle: 1200,
    });
    raw.processes = Some(vec![sample_proc(1, "alpha", 210, 10, 256)]);
    let (sample, _) = health_sample(1_000_000, raw, Some(&stale));
    assert_eq!(sample.sample_interval_ms, 30_000);
    assert_eq!(sample.cpu_percent, None);
    assert!(sample
        .processes
        .unwrap()
        .iter()
        .all(|row| row.cpu_percent.is_none()));
}

#[test]
fn health_sampler_reset_forgets_the_previous_sample() {
    let mut sampler = HealthSampler::default();
    let first = sampler.sample(10_000);
    assert_eq!(first.sampled_at_ms, 10_000);
    assert!(sampler.latest().is_some());
    sampler.reset();
    assert!(sampler.latest().is_none());
}
