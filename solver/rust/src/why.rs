//! `ACCEL_WHY=1`: why the search keeps nodes and why nodes fail to pin, printed to stderr with every progress line
//! and at the end. For stalls and slow proofs (the `diagnose-rust-stall` skill): a node kept on a near-tie loss bound
//! is pruned by the Handling tiebreak only once it pins (its exact loss is known), so these two tallies say where a
//! search spends its nodes. Counting is off unless the variable is set; the deferral count is always kept (progress
//! key `df`).
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::{Mutex, OnceLock};

pub fn on() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var_os("ACCEL_WHY").is_some())
}

/// Pinned tunings that ran over budget and were deferred (retried with 4x the budget once the frontier is empty).
/// A count that climbs while `n` stands still is a tuning that cannot finish.
pub static DEFERRALS: AtomicU64 = AtomicU64::new(0);

/// Pinnable nodes left untuned because their own bound already kills them in this phase.
pub static DEAD_PINS: AtomicU64 = AtomicU64::new(0);

/// Max keep test outcomes (`Search::max_alive`).
pub const KEEP: [&str; 7] = ["dead", "no incumbent", "loss< pinned", "loss< unpinned", "loss= unpinned", "loss= handling<", "loss= handling="];
static KEEP_N: [AtomicU64; 7] = [const { AtomicU64::new(0) }; 7];

/// Pin outcomes (`Bounder::node`): pinned nodes and the first reason an unpinned one failed.
pub const PIN: [&str; 6] = ["pinned", "pinned flat", "uncertain item", "open loss slot", "mapping not flat", "schedule or RMS unknown"];
static PIN_N: [AtomicU64; 6] = [const { AtomicU64::new(0) }; 6];
static SAMPLE: Mutex<String> = Mutex::new(String::new());

pub fn keep(k: usize) {
    KEEP_N[k].fetch_add(1, Relaxed);
}

/// Count a pin outcome; every 2^20th unpinned one records `sample()` (the open loss slots' decision indices, in the
/// printed decision order).
pub fn pin(k: usize, sample: impl FnOnce() -> String) {
    let n = PIN_N[k].fetch_add(1, Relaxed);
    if k >= 2 && n & 0xF_FFFF == 0 {
        if let Ok(mut s) = SAMPLE.lock() {
            *s = format!("{}: {}", PIN[k], sample());
        }
    }
}

pub fn report() -> String {
    let list = |names: &[&str], counts: &[AtomicU64]| {
        names.iter().zip(counts).map(|(n, c)| format!("{n} {}", c.load(Relaxed))).collect::<Vec<_>>().join(", ")
    };
    let sample = SAMPLE.lock().map(|s| s.clone()).unwrap_or_default();
    format!("why: max keep [{}]; pin [{}]; dead, not tuned {}; deferrals {}; sample {}", list(&KEEP, &KEEP_N), list(&PIN, &PIN_N),
        DEAD_PINS.load(Relaxed), DEFERRALS.load(Relaxed), if sample.is_empty() { "-" } else { &sample })
}
