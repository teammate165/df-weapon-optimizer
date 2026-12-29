//! Where a solve's time goes (`ACCEL_PROFILE=1`): per part of the search its calls, how many of them closed something, and its
//! time, summed over the threads. A part's time holds that of the parts it calls.

use std::collections::BTreeMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Default, Clone, Copy)]
struct Tally {
    calls: u64,
    closed: u64,
    time: Duration,
    in_vain: Duration,
}

static PARTS: Mutex<BTreeMap<&str, Tally>> = Mutex::new(BTreeMap::new());

fn on() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var_os("ACCEL_PROFILE").is_some())
}

/// Runs `work`; `closed` says of its result whether it was worth it.
pub fn part<R>(name: &'static str, work: impl FnOnce() -> R, closed: impl FnOnce(&R) -> bool) -> R {
    if !on() {
        return work();
    }
    let begun = Instant::now();
    let r = work();
    let (time, closed) = (begun.elapsed(), closed(&r));
    let mut parts = PARTS.lock().unwrap();
    let t = parts.entry(name).or_default();
    t.calls += 1;
    t.time += time;
    if closed { t.closed += 1 } else { t.in_vain += time }
    r
}

pub fn print() {
    for (name, t) in PARTS.lock().unwrap().iter() {
        eprintln!("profile: {name:14} {:8.2} s {:9} calls {:8.1} us each | {:9} closed something, {:.2} s in vain", t.time.as_secs_f64(), t.calls,
            t.time.as_secs_f64() * 1e6 / t.calls as f64, t.closed, t.in_vain.as_secs_f64());
    }
}
