//! `solver score [--model <file>]`: NDJSON scoring service.
//! stdin: the model JSON on the first line (unless --model is given), then one request per line:
//!   {"id": any, "config": [{"slotPath": "...", "itemId": "..."}], "tunes": {path: {tuneId: value}},
//!    "weights": [["pattern", 0.5], ["camera", 0], ["kick", 0.5]]}
//! stdout: one result per request: {"id", "ok": true, "loss", "handling", "cost", "components", "mounted"}
//! or {"id", "ok": false, "error"}. Logs go to stderr. Exit 1 on a model error.
#[global_allocator]
static LISTS: solver::alloc::Lists = solver::alloc::Lists;

use solver::bound::{Bounder, Contrib};
use solver::tune::{best_tuning, loss_ties, Row, TuneStats};
use solver::boxeval::{Evaluator, Limits};
use solver::dominance::Directions;
use solver::fold::Tunes;
use solver::legal::Legality;
use solver::search::{Options, Search};
use solver::model::Model;
use solver::scorer::Prepared;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{self, BufRead, BufWriter, Write};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::Arc;

#[derive(Deserialize)]
struct ConfigRow {
    #[serde(rename = "slotPath")]
    slot_path: String,
    #[serde(rename = "itemId")]
    item_id: String,
}

#[derive(Deserialize)]
struct Request {
    id: Value,
    config: Vec<ConfigRow>,
    #[serde(default)]
    tunes: Tunes,
    weights: Vec<(String, f64)>,
}

/// Windows HighQoS (spec §7): opt the process out of power throttling (EcoQoS), so Windows does not move its
/// workers to efficiency cores at low clocks, instead of raising its priority. A no-op elsewhere or on failure.
#[cfg(windows)]
fn high_qos() {
    #[repr(C)]
    struct PowerThrottlingState {
        version: u32,
        control_mask: u32,
        state_mask: u32,
    }
    unsafe extern "system" {
        fn GetCurrentProcess() -> isize;
        fn SetProcessInformation(process: isize, class: i32, info: *mut std::ffi::c_void, size: u32) -> i32;
    }
    const PROCESS_POWER_THROTTLING: i32 = 4; // ProcessPowerThrottling
    const EXECUTION_SPEED: u32 = 0x1; // PROCESS_POWER_THROTTLING_EXECUTION_SPEED
    let mut state = PowerThrottlingState { version: 1, control_mask: EXECUTION_SPEED, state_mask: 0 };
    // SAFETY: a valid pseudo-handle and a correctly sized, initialized PROCESS_POWER_THROTTLING_STATE.
    let ok = unsafe {
        SetProcessInformation(GetCurrentProcess(), PROCESS_POWER_THROTTLING, &mut state as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<PowerThrottlingState>() as u32)
    };
    if ok == 0 {
        eprintln!("HighQoS: SetProcessInformation failed; continuing with default scheduling");
    }
}

#[cfg(not(windows))]
fn high_qos() {}

fn flag<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).map(String::as_str)
}

/// `stat`: a stat limit of the request, lower is better, set to a value some build is known to reach. `precision`: the
/// result is certified when nothing below its value / precision fits.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct QuickSpec {
    stat: String,
    precision: f64,
    /// Look for a slightly faster build before each proof, and try two swaps at once: pays off when the recoil cap leaves
    /// room (All-Round), costs Low Recoil time (2026-12-27).
    #[serde(default)]
    pairs: bool,
    /// Experiment: the stat is the goal and the recoil cap a budget, in one search to an exact proof (`single_search`).
    #[serde(default)]
    single: bool,
    /// Percent for percent: the least felt recoil times the stat, the recoil cap a ceiling (`trade_search`).
    #[serde(default)]
    trade: bool,
    /// With `trade`: then the steadiest build that trades nearly as well (`steadiest`).
    #[serde(default)]
    steady: Option<Steady>,
    /// With `trade`: then Min and Balanced, by price (`trade_tiers`). The highest value of `stat` a Min may have.
    #[serde(default)]
    tiers: Option<f64>,
    /// With `trade`: then up to two alternates in what is left of the time (`trade_alternates`).
    #[serde(default)]
    apart: bool,
    /// Also find up to two alternates (`quick_alternates`).
    #[serde(default)]
    alternates: Option<QuickAlternates>,
}

/// `slack`: how much worse than the found trade the steadier build may trade. `floor`: the loss below which steadiness no
/// longer counts, only the trade.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Steady {
    slack: f64,
    floor: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct QuickAlternates {
    /// An alternate's loss is at most this times the least loss of any build that differs enough.
    loss_ratio: f64,
    /// Stat limits that rise to that least-loss build's own value where it is higher.
    limits: Vec<(String, f64)>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SolveRequest {
    weights: HashMap<String, f64>,
    #[serde(default)]
    stat_limits: HashMap<String, f64>,
    /// `minimum_stats` as ordered pairs (`shortfall` sums in request order).
    #[serde(default)]
    minimum_stats: Vec<(String, f64)>,
    /// `pattern_constraint.maximum` (`createPatternConstraint`, computed by the front door).
    #[serde(default)]
    pattern_max: Option<f64>,
    /// Lowest Recoil only: the loss must be at most this (the quick build, `tools/quick_build.mjs`).
    #[serde(default)]
    recoil_max: Option<f64>,
    /// Tighten one stat limit as far as some build still meets every limit and `recoil_max`, then return the lowest recoil
    /// at that limit (the quick build).
    #[serde(default)]
    quick: Option<QuickSpec>,
    /// Custom priority list (`preset: 'custom'`); absent: Lowest Recoil.
    #[serde(default)]
    objective: Option<Vec<solver::objective::TermSpec>>,
    /// Search and report Max alone (an all-weapons "lowest X" table needs nothing else).
    #[serde(default)]
    max_only: bool,
    /// Operations: Max and up to two alternates that differ in enough parts, instead of Min and Balanced.
    #[serde(default)]
    alternates: bool,
}

/// The request's constraints (`tools/optimizer_policy.mjs` semantics), and the stat-limit ids ignored on this weapon
/// (the pack lacks data the stat requires, as `ignoredStatIds` reports).
fn parse_limits(p: &Prepared, request: &SolveRequest) -> Result<(Limits, Vec<String>), String> {
    let m = &p.model;
    let mut limits = Limits::default();
    let mut ignored = Vec::new();
    let mut ids: Vec<&String> = request.stat_limits.keys().collect();
    ids.sort();
    for id in ids {
        let value = request.stat_limits[id];
        let Some(stat) = m.detailed_stats.iter().position(|s| &s.id == id) else {
            return Err(format!("stat_limits requires known detailed stats: {id} is not in the model's registry"));
        };
        if !value.is_finite() || value < 0.0 {
            return Err("stat_limits requires known detailed stats and finite nonnegative values".into());
        }
        let s = &m.detailed_stats[stat];
        if !s.available {
            ignored.push(id.clone());
            continue;
        }
        limits.stats.push(solver::stats::StatLimit { id: id.clone(), stat, limit: value, minimum: s.direction == "min" });
    }
    for (key, minimum) in &request.minimum_stats {
        let Some(&(_, main)) = solver::stats::FLOOR_STATS.iter().find(|(k, _)| k == key) else {
            return Err("minimum_stats accepts nonnegative control, handling, stability and accuracy only".into());
        };
        if !minimum.is_finite() || *minimum < 0.0 {
            return Err("minimum_stats accepts nonnegative control, handling, stability and accuracy only".into());
        }
        let name = format!("WeaponMainAttribute.MainAttrValues.{main}");
        let target = m.targets.iter().position(|t| *t == name).ok_or_else(|| format!("model lacks {name}"))? as u32;
        let base = m.main_attr_bases.get(main).copied().flatten().unwrap_or(f64::NAN);
        limits.floors.push(solver::stats::Floor { key: key.clone(), main: target, base, minimum: *minimum });
    }
    if let Some(cap) = request.pattern_max {
        if !cap.is_finite() {
            return Err("pattern cap must be finite".into());
        }
        limits.pattern_max = Some(cap);
    }
    if let Some(cap) = request.recoil_max {
        if !cap.is_finite() || request.objective.is_some() {
            return Err("recoil cap must be finite and applies to Lowest Recoil only".into());
        }
        limits.recoil_max = Some(cap);
    }
    Ok((limits, ignored))
}

/// The constrained values of a build: each limited stat (`detailedValues`) and each floored main stat.
fn constrained_values(p: &Prepared, limits: &Limits, config: &[(String, String)], tunes: &Tunes) -> Result<(Value, Value), String> {
    let (mounted, _) = p.graph.mount(&p.model.mounts, config)?;
    let state = solver::fold::evaluate(p, &mounted, tunes)?;
    let mut detailed = serde_json::Map::new();
    for s in &limits.stats {
        let v = solver::stats::value(p, &state, &p.model.detailed_stats[s.stat].value)?;
        detailed.insert(s.id.clone(), json!(v.json()));
    }
    let mut stats = serde_json::Map::new();
    for f in &limits.floors {
        stats.insert(f.key.clone(), json!(Limits::floor_value(&state, f)));
    }
    Ok((Value::Object(detailed), Value::Object(stats)))
}

fn row_json(p: &Prepared, row: &solver::tune::Row) -> Value {
    let _ = p;
    solver::search::row_json(row)
}

/// Someone asked the solve to stop (the quick search also sets the stop flag itself, between its steps).
static STOP_ASKED: AtomicBool = AtomicBool::new(false);

/// Ctrl+C / Ctrl+Break (Windows console): the first one sets the stop flag, so the search ends with its best
/// builds as Best found (and a checkpoint with `--checkpoint`); a second one terminates as usual.
static CONSOLE_STOP: std::sync::OnceLock<Arc<AtomicBool>> = std::sync::OnceLock::new();

#[cfg(windows)]
fn stop_on_ctrl_c(stop: Arc<AtomicBool>) {
    unsafe extern "system" fn handler(kind: u32) -> i32 {
        // CTRL_C_EVENT 0, CTRL_BREAK_EVENT 1.
        match (kind, CONSOLE_STOP.get()) {
            (0 | 1, Some(flag)) if !STOP_ASKED.swap(true, AtomicOrdering::SeqCst) => {
                flag.store(true, AtomicOrdering::SeqCst);
                eprintln!("solver: stop requested (Ctrl+C); finishing with Best found results");
                1
            }
            _ => 0,
        }
    }
    unsafe extern "system" {
        fn SetConsoleCtrlHandler(handler: Option<unsafe extern "system" fn(u32) -> i32>, add: i32) -> i32;
    }
    let _ = CONSOLE_STOP.set(stop);
    // SAFETY: registers a handler with the documented signature; it only touches an atomic.
    unsafe {
        SetConsoleCtrlHandler(Some(handler), 1);
    }
}

#[cfg(not(windows))]
fn stop_on_ctrl_c(stop: Arc<AtomicBool>) {
    let _ = CONSOLE_STOP.set(stop);
}

/// Commands on stdin after the model and request (spec §8), one JSON object per line: `{"cmd":"stop"}` or
/// `{"cmd":"pause"}` (both end the search with Best found results; with `--checkpoint` the open state is saved,
/// so a pause is a stop that can be resumed). End of input changes nothing.
fn read_commands(stop: Arc<AtomicBool>) {
    // WASI preview 1 has no threads: the browser runner stops a search by terminating its worker, and returns the
    // last `--hook-ms` line's rows.
    if cfg!(target_os = "wasi") {
        let _ = stop;
        return;
    }
    std::thread::spawn(move || {
        for line in io::stdin().lines() {
            let Ok(line) = line else { break };
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            match serde_json::from_str::<Value>(line).ok().and_then(|v| v.get("cmd").and_then(Value::as_str).map(String::from)).as_deref() {
                Some("stop") | Some("pause") => {
                    eprintln!("solver: stop requested on stdin");
                    STOP_ASKED.store(true, AtomicOrdering::SeqCst);
                    stop.store(true, AtomicOrdering::SeqCst);
                }
                _ => eprintln!("solver: ignored stdin line (expected {{\"cmd\":\"stop\"}} or {{\"cmd\":\"pause\"}})"),
            }
        }
    });
}

/// FNV-1a 64-bit hash of the model text: a checkpoint resumes only on the exact model it was saved from.
fn fnv1a(text: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in text.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

/// `solver solve (--model <file> [--request '<json>'] | --stdin) [--seconds 0] [--threads N] [--progress]
/// [--progress-seconds 2] [--checkpoint <file>] [--resume <file>] [--dive <depth>] ...`
///
/// With `--stdin` the model is the first stdin line and the request the second (spec §8 protocol); later lines
/// are commands (`read_commands`), read in every mode. Progress lines (`search::progress_line`) and the final
/// result go to stdout, one JSON object per line, the result last; logs go to stderr. Exit 0 = every phase
/// certified, 2 = Best found (interrupted or open), 1 = error.
fn solve(args: &[String]) -> Result<i32, String> {
    let (text, request_text) = if args.iter().any(|a| a == "--stdin") {
        let line = |what: &str| -> Result<String, String> {
            let mut s = String::new();
            match io::stdin().read_line(&mut s) {
                Ok(0) => Err(format!("--stdin: no {what} line")),
                Ok(_) => Ok(s.trim_end_matches(['\r', '\n']).to_string()),
                Err(e) => Err(e.to_string()),
            }
        };
        let model = line("model")?;
        (model, line("request")?)
    } else {
        let file = flag(args, "--model").ok_or("solve needs --model <file> or --stdin")?;
        let text = std::fs::read_to_string(file).map_err(|e| e.to_string())?;
        (text, flag(args, "--request").unwrap_or("{\"weights\":{\"pattern\":0.5,\"camera\":0,\"kick\":0.5}}").to_string())
    };
    let stop = Arc::new(AtomicBool::new(false));
    read_commands(stop.clone());
    stop_on_ctrl_c(stop.clone());
    let request: SolveRequest = serde_json::from_str(&request_text).map_err(|e| {
        format!("bad request: {e}. Bans, locks and the budget belong in the exported model: use tools/rust_solve.mjs, or exportModel's request")
    })?;
    let request_value: Value = serde_json::from_str(&request_text).map_err(|e| format!("bad request: {e}"))?;
    let model_hash = fnv1a(&text);
    let seconds: f64 = flag(args, "--seconds").unwrap_or("0").parse().map_err(|_| "bad --seconds")?;
    let started = std::time::Instant::now();
    let model = Model::parse(&text)?;
    let stamp = model.stamp.clone();
    let prepared = Prepared::new(model)?;
    // Weight order as the request gives them (JSON object order is not kept: use the preset's key order).
    let mut weights: Vec<(String, f64)> = ["pattern", "camera", "kick"]
        .iter()
        .map(|k| (k.to_string(), request.weights.get(*k).copied().unwrap_or(0.0)))
        .collect();
    let (mut limits, ignored_limits) = parse_limits(&prepared, &request)?;
    let objective = match &request.objective {
        Some(specs) => solver::objective::Objective::parse(&prepared, specs)?,
        None => solver::objective::Objective::recoil(),
    };
    // A Custom perceived recoil entry scores Lowest Recoil at the default weights, whatever the request carries.
    if objective.has_recoil() {
        weights = solver::scorer::default_weights(&prepared.model.perceived);
    }
    let mut legality = Legality::new(&prepared.model.mounts)?;
    legality.settle();
    let m = &prepared.model;
    let gather = |key: &str| -> Vec<String> {
        let mut v: Vec<String> = m.references.get(key).cloned().flatten().into_iter().collect();
        for item in m.items.values() {
            for op in &item.ops {
                if let Some(r) = &op.reference {
                    if r.key == key && !v.contains(&r.value) {
                        v.push(r.value.clone());
                    }
                }
            }
        }
        v
    };
    let reachable: HashMap<String, Vec<String>> = m.references.keys().map(|k| (k.clone(), gather(k))).collect();
    let evaluator = |limits: Limits, objective: solver::objective::Objective| Evaluator::new(&prepared, &weights, (-400, 400), gather("adsRecoilProfileId"), &gather("aimingProfileId"), limits, &reachable, objective);
    let eval = evaluator(limits.clone(), objective.clone())?;
    // Warfare has no prices (every cost 0, no budget): the budget is 0 and only Max is searched.
    let priceless = m.mode == "mp";
    let budget = if priceless { 0.0 } else { m.mounts.budget.ok_or("Detonation or Operations budget required")? };
    let mut block_spans: Vec<(usize, usize)> = Vec::new();
    let alternates = request.alternates && !request.max_only && !priceless;
    let quick_alternates = request.quick.as_ref().and_then(|q| q.alternates.as_ref());
    let told_apart = alternates || quick_alternates.is_some();
    // Choices another one makes needless (`dominance.rs`). Only the parts' own numbers are read here, which know no budget:
    // at 0 the tables are one level deep. The sampling test wants every build, so there they stay.
    let mut dominated = 0;
    // The same for All-Round's alternates, which are told apart: the dropped choices, then the order.
    let mut apart_plan: Option<(Vec<Vec<Option<u16>>>, Vec<String>)> = request.quick.as_ref().filter(|q| q.trade && q.apart).map(|_| Default::default());
    if !args.iter().any(|a| a == "--no-dominance" || a == "--check-bound") {
        let parts = Bounder::new(&prepared, &legality, evaluator(limits.clone(), objective.clone())?, 0.0)?;
        let dirs = Directions::new(&prepared.model, &parts, &solver::packages::request_directions(&prepared.model, &limits, &objective));
        let gone = solver::dominance::dominated(&prepared.model, &legality, &parts, &dirs, told_apart);
        if let Some(plan) = &mut apart_plan {
            plan.0 = solver::dominance::dominated(&prepared.model, &legality, &parts, &dirs, true);
        }
        dominated = gone.iter().flatten().flatten().count();
        legality.forbid(&gone);
    }
    let mut bounder = Bounder::new(&prepared, &legality, eval, budget)?;
    // Decision order: the slots whose open table loosens the root bound most go first; a slot follows the
    // slot of its host. (Any order is exact; this one makes bounds tight early.)
    {
        let n = legality.groups.len();
        // Blocks (ticket 03): `--blocks <path,...>` makes a host's subtree follow it contiguously, as one choice. Off by
        // default: with the barrel as one, .357 bounded every mix of its patches and lasers (980k nodes, 955 without),
        // and no weapon's quick search was faster (2026-12-26).
        let blocks: Vec<String> = match flag(args, "--blocks") {
            Some(v) if v != "none" => v.split(',').map(String::from).collect(),
            _ => Vec::new(),
        };
        // Influence reads the plain bound (no joint kick bound): a joint-aware order took M4A1 kick-only Max from 45k to
        // 3.7k nodes but QJB 201 50/50 from 7.5M to 9.6M (1 thread, 2026-12-07); the order is its own experiment.
        let joint = bounder.eval.joint.take();
        let influence: Vec<f64> = (0..n).map(|g| bounder.slot_influence(&prepared, g)).collect();
        // At equal influence, groups that can change the loss go first: a node pins (exact loss, so loss ties fall to
        // the Handling tiebreak) only once every such group is decided. M4A1 camera-only, 2026-12-07.
        let touches: Vec<bool> = (0..n).map(|g| bounder.decision_touches_loss(g)).collect();
        // Then, for a Custom list, slots that loosen the first tiebreak most (AKM lowest gun kick, then ADS time: the
        // ADS parts went last, so tied nodes kept a loose ADS bound).
        let tail_inf: Vec<f64> = (0..n).map(|g| if objective.custom { bounder.slot_tail_influence(&prepared, g) } else { 0.0 }).collect();
        let index: HashMap<&str, usize> = legality.groups.iter().enumerate().map(|(i, g)| (g.path.as_str(), i)).collect();
        let parent = |g: usize| -> Option<usize> {
            let path = &legality.groups[g].path;
            let mut p = path.as_str();
            while let Some((head, _)) = p.rsplit_once('/') {
                if let Some(&i) = index.get(head) {
                    return Some(i);
                }
                p = head;
            }
            None
        };
        let parents: Vec<Option<usize>> = (0..n).map(parent).collect();
        // Alternates: parts that tell two builds apart go before the rest, so a branch that cannot differ enough ends
        // before its patches and sights are enumerated.
        let counts: Vec<bool> = (0..n).map(|g| legality.groups[g].choices.iter().any(|c| prepared.model.mounts.players[c.player].family.is_some())).collect();
        // Influence sees neither: a locked slot counts as possibly empty until it is decided (SG552, locked magazine
        // under an ADS limit: bound 22.5 to 26.6), and an open firing schedule counts as the slowest one (QJB 201 gas
        // block: 1.6 to 5.3). So locked slots go first, then those that change a schedule the score reads (2026-12-26).
        let first: Vec<(bool, bool)> = (0..n).map(|g| (legality.groups[g].filled, bounder.decision_times(g))).collect();
        let under = |g: usize, host: usize| -> bool {
            let mut q = parents[g];
            while let Some(x) = q {
                if x == host {
                    return true;
                }
                q = parents[x];
            }
            false
        };
        // Gating (research note 16): x gates h when an item's activation reads x and the item carries h (h is its
        // slot's group or in its subtree), x not being h or one of h's hosts. QJB 201's slot 5 magazine switches slot
        // 72's default barrel on and slot 2's barrels off; left late, the bound counts both hosts' subtrees.
        let mut gates: Vec<Vec<usize>> = vec![Vec::new(); n];
        for (reads, carried) in bounder.activation_links(&legality) {
            for &x in &reads {
                for &h in &carried {
                    if x != h && !under(h, x) && !gates[x].contains(&h) {
                        gates[x].push(h);
                    }
                }
            }
        }
        // A gating group ranks with the most influential unplaced group it gates, and goes before it.
        let lift = |g: usize, placed: &[bool]| gates[g].iter().filter(|&&h| !placed[h]).fold((influence[g], false), |(m, _), &h| (m.max(influence[h]), true));
        // The slots in walk order.
        let mut arrange = |told_apart: bool| {
            let counted: Vec<bool> = counts.iter().map(|&c| c && told_apart).collect();
            let mut placed = vec![false; n];
            let mut order = Vec::with_capacity(n);
            while order.len() < n {
                let next = (0..n)
                    .filter(|&g| !placed[g] && parents[g].is_none_or(|q| placed[q]))
                    .max_by(|&a, &b| {
                        let (la, ga) = lift(a, &placed);
                        let (lb, gb) = lift(b, &placed);
                        first[a].cmp(&first[b]).then(counted[a].cmp(&counted[b])).then(la.total_cmp(&lb)).then(ga.cmp(&gb)).then(influence[a].total_cmp(&influence[b])).then(touches[a].cmp(&touches[b])).then(tail_inf[a].total_cmp(&tail_inf[b])).then(b.cmp(&a))
                    })
                    .unwrap();
                placed[next] = true;
                order.push(next);
                if blocks.contains(&legality.groups[next].path) {
                    // A block (ticket 03): the host's whole subtree follows it contiguously, in the same order rule.
                    let start = order.len() - 1;
                    while let Some(g) = (0..n)
                        .filter(|&g| !placed[g] && under(g, next) && parents[g].is_none_or(|q| placed[q]))
                        .max_by(|&a, &b| first[a].cmp(&first[b]).then(counted[a].cmp(&counted[b])).then(influence[a].total_cmp(&influence[b])).then(touches[a].cmp(&touches[b])).then(tail_inf[a].total_cmp(&tail_inf[b])).then(b.cmp(&a)))
                    {
                        placed[g] = true;
                        order.push(g);
                    }
                    block_spans.push((start, order.len()));
                }
            }
            order
        };
        if let Some(plan) = &mut apart_plan {
            plan.1 = arrange(true).into_iter().map(|g| legality.groups[g].path.clone()).collect();
        }
        let order = arrange(told_apart);
        drop(index);
        let report: Vec<String> = order.iter().map(|&g| format!("{}:{:.2}{}", legality.groups[g].path, influence[g], if gates[g].is_empty() { "" } else { "*" })).collect();
        eprintln!("decision order {}", report.join(" "));
        legality.reorder(&order);
        bounder.reorder(&order);
        bounder.eval.joint = joint;
    }
    if args.iter().any(|a| a == "--diag") {
        let (split, full) = bounder.root_diagnostics(&prepared);
        eprintln!("root loss bound: budget split within the root table {split}, slot tables at full budget {full}");
        eprintln!("joint kick: {:?}", bounder.eval.joint.as_ref().map(|j| j.lambda));
    }
    bounder.per_slot_only = args.iter().any(|a| a == "--per-slot-bound");
    if let Some(n) = flag(args, "--check-bound") {
        let samples: usize = n.parse().map_err(|_| "--check-bound needs a count")?;
        // --raise <rule>:<factor> makes one rule unsound, to show that the sampling notices. Never read by a solve.
        if let Some(v) = flag(args, "--raise") {
            let (rule, factor) = v.split_once(':').and_then(|(r, f)| Some((r, f.parse::<f64>().ok()?))).ok_or("--raise needs <rule>:<factor>")?;
            match rule {
                "joint" => bounder.eval.joint.as_mut().ok_or("--raise joint: the joint kick bound is off here")?.raise(factor),
                "dominance" => {} // below
                _ => return Err(format!("--raise: unknown rule {rule}")),
            }
        }
        let mut dirs = Directions::new(&prepared.model, &bounder, &solver::packages::request_directions(&prepared.model, &limits, &objective));
        if flag(args, "--raise").is_some_and(|v| v.starts_with("dominance")) {
            dirs.blind();
        }
        return check_bound(&prepared, &legality, &bounder, &dirs, samples);
    }
    if let Some(cfg) = flag(args, "--diag-config") {
        let rows: Vec<ConfigRow> = serde_json::from_str(cfg).map_err(|e| e.to_string())?;
        let mut assign = vec![0u16; legality.groups.len()];
        let mut cost = 0.0;
        for r in &rows {
            let pi = prepared.model.mounts.players.iter().position(|p| p.path == r.slot_path && p.item == r.item_id).ok_or("no player")?;
            let (g, c) = legality.player_choice[pi].ok_or("not a decision")?;
            assign[g] = c as u16;
            cost += legality.groups[g].choices[c - 1].cost;
        }
        let mut s = legality.session();
        s.set(&assign);
        eprintln!("possible {}", s.possible());
        let nb = bounder.node(&prepared, &mut s, cost);
        eprintln!("leaf bound loss {} tail {:?}", nb.loss, nb.tail);
        bounder.debug_box(&prepared, &mut s);
        // ACCEL_DIAG_NO_TUNE skips the layout's tuning (minutes under tight two-sided limits) to reach the depth trace.
        if std::env::var_os("ACCEL_DIAG_NO_TUNE").is_none() {
            let config: Vec<(String, String)> = rows.iter().map(|r| (r.slot_path.clone(), r.item_id.clone())).collect();
            let (mounted, cost) = prepared.graph.mount(&prepared.model.mounts, &config)?;
            let mut st = solver::tune::TuneStats::default();
            let t0 = std::time::Instant::now();
            let row = solver::tune::best_tuning(&prepared, &bounder, &config, &mounted, cost, &mut st, None)?;
            eprintln!("best tuning {:?} leaves {} bounds {} in {:?}", row.map(|r| (r.loss, r.tail, r.tunes_key)), st.leaves, st.bounds, t0.elapsed());
        }
        let mut prefix = vec![solver::legal::UNDECIDED; legality.groups.len()];
        let mut pc = 0.0;
        for d in 0..legality.groups.len() {
            prefix[d] = assign[d];
            if assign[d] > 0 {
                pc += legality.groups[d].choices[assign[d] as usize - 1].cost;
            }
            s.set(&prefix);
            let nb = bounder.node(&prepared, &mut s, pc);
            eprintln!("depth {} ({}={}) bound {:.4}", d + 1, legality.groups[d].path, assign[d], nb.loss);
        }
    }
    let dive = flag(args, "--dive").map(|d| d.parse().unwrap_or(0)).unwrap_or(legality.groups.len() / 2);
    let mut block_end = Vec::new();
    if args.iter().any(|a| a == "--flatten") {
        block_end = (1..=legality.groups.len()).collect();
        for &(a, b) in &block_spans {
            block_end[a] = b;
        }
    }
    // Interchangeable patch slots and patch packages (spec §5.4 carried-over reductions); --no-symmetry and
    // --no-packages (--no-dominance: layer 1 only) turn them off for measurements and certificate comparisons.
    let mut inexact_tuned: std::collections::HashSet<u32> = std::collections::HashSet::new();
    for controls in prepared.model.controls.values() {
        for control in controls.iter().filter(|c| c.present) {
            for (writes, modifier, values) in solver::bound::control_functions(&prepared, control) {
                if modifier == solver::model::Modifier::Add && values.iter().any(|v| v.is_finite() && (v.fract() != 0.0 || v.abs() > (1u64 << 20) as f64)) {
                    inexact_tuned.extend(writes);
                }
            }
        }
    }
    // The builds the search may merge.
    let reduce = |legality: &Legality, told_apart: bool| {
        let symmetry = if args.iter().any(|a| a == "--no-symmetry") {
            solver::symmetry::Symmetry::none(legality.groups.len())
        } else {
            solver::symmetry::Symmetry::new(&prepared.model, legality, &|w| inexact_tuned.contains(&w), told_apart)
        };
        let packages = if args.iter().any(|a| a == "--no-packages") {
            None
        } else {
            let directions = solver::packages::request_directions(&prepared.model, &limits, &objective);
            solver::packages::Packages::new(&prepared.model, legality, &|w| inexact_tuned.contains(&w), &directions,
                !args.iter().any(|a| a == "--no-dominance"), told_apart)
        };
        (symmetry, packages)
    };
    let (symmetry, packages) = reduce(&legality, told_apart);
    let package_json = packages.as_ref().map(|k| json!({"layer1": k.layer1, "layer3": k.layer3}));
    eprintln!("patch packages {package_json:?}");
    let pair_names: Vec<String> = bounder.eval.links.pairs.iter().map(|&(x, y, k)| format!("{}*{k}~{}", prepared.model.targets[bounder.eval.target_ids[x] as usize], prepared.model.targets[bounder.eval.target_ids[y] as usize])).collect();
    eprintln!("coupled pairs {pair_names:?}; Mult_A lattices {:?}", bounder.eval.lattice);
    let classes: Vec<Vec<&str>> = symmetry.classes().iter().map(|c| c.iter().map(|&g| legality.groups[g].path.as_str()).collect()).collect();
    eprintln!("symmetry classes {classes:?}, {dominated} dominated choices dropped");
    let prep_ms = started.elapsed().as_secs_f64() * 1e3;
    let (vars, rows, terms) = legality.size();
    eprintln!("prepared in {prep_ms:.0} ms: {} decision groups, {} table cells, {} levels; legality {vars} variables, {rows} rows, {terms} terms",
        legality.groups.len(), bounder.table_cells(), bounder.levels.count);
    let classes_json = json!(classes);
    // Spec §7: one worker per logical CPU unless --threads says otherwise, with Windows HighQoS.
    let threads = match flag(args, "--threads") {
        Some(t) => t.parse::<usize>().map_err(|_| "--threads needs a positive count")?.max(1),
        None => std::thread::available_parallelism().map_or(1, |n| n.get()),
    };
    high_qos();
    // Pause/resume (spec §8): a checkpoint names the exact question and node encoding it was saved under: the
    // model stamp and text hash, the request, the decision groups in walk order and the flags that change which
    // nodes exist. Resuming anything else is refused.
    let search_flags: Vec<String> = ["--flatten", "--no-symmetry", "--no-packages", "--no-dominance", "--per-slot-bound"]
        .iter().filter(|f| args.iter().any(|a| a == *f)).map(|f| f.to_string())
        .chain(flag(args, "--blocks").map(|b| format!("--blocks {b}")))
        .collect();
    let order: Vec<String> = legality.groups.iter().map(|g| format!("{}:{}", g.path, g.choices.len())).collect();
    let identity = json!({"stamp": {"schema": stamp.schema, "runtime_hash": stamp.runtime_hash, "data_version": stamp.data_version,
        "data_hash": stamp.data_hash}, "model_hash": model_hash, "request": request_value, "order": order, "flags": search_flags});
    let resume = match flag(args, "--resume") {
        None => None,
        Some(file) => {
            let saved: Value = serde_json::from_str(&std::fs::read_to_string(file).map_err(|e| format!("--resume {file}: {e}"))?)
                .map_err(|e| format!("--resume {file}: {e}"))?;
            if saved.get("kind").and_then(Value::as_str) != Some("rust-checkpoint") || saved.get("version") != Some(&json!(1)) {
                return Err(format!("--resume {file}: not a Rust solver checkpoint (version 1)"));
            }
            for key in ["stamp", "model_hash", "request", "order", "flags"] {
                if saved.get(key) != identity.get(key) {
                    return Err(format!("--resume {file}: refused, the checkpoint's {key} differs from this solve's ({} vs {})",
                        saved.get(key).map_or("null".into(), |v| v.to_string()), identity[key]));
                }
            }
            let state: solver::search::Saved = serde_json::from_value(saved["state"].clone()).map_err(|e| format!("--resume {file}: {e}"))?;
            eprintln!("resuming {file}: phase {}, {} open and {} parked nodes, {} ms so far", state.stage, state.frontier.len(), state.parked.len(), state.elapsed_ms);
            Some(state)
        }
    };
    let progress_every: f64 = if args.iter().any(|a| a == "--progress") {
        flag(args, "--progress-seconds").unwrap_or("2").parse().map_err(|_| "bad --progress-seconds")?
    } else {
        0.0
    };
    let resumed = resume.is_some();
    let stop_after = match flag(args, "--stop-after") {
        None => None,
        Some(v) => {
            // <max|min|bal>:<nodes> stops between nodes; tune:<bounds> stops inside a tuning, once a worker's tunings
            // have evaluated that many bounds (phase index 3); quick:<steps> stops the quick build after that many
            // limits tried (phase index 4).
            let (phase, nodes) = v.split_once(':').ok_or("--stop-after needs <max|min|bal|tune|quick>:<count>")?;
            let phase = ["max", "min", "bal", "tune", "quick"].iter().position(|p| *p == phase).ok_or("--stop-after phase: max, min, bal, tune or quick")?;
            Some((phase, nodes.parse::<u64>().map_err(|_| "--stop-after nodes: a count")?))
        }
    };
    // Bounded frontier (spec §5.2): open and parked node caps (see search.rs `Pool`); they change node counts, never
    // certificates, so checkpoints do not record them.
    let cap = |name: &str, default: usize| -> Result<usize, String> {
        flag(args, name).map_or(Ok(default), |v| v.parse::<usize>().map_err(|_| format!("{name} needs a count")).map(|v| v.max(1)))
    };
    let frontier_cap = cap("--frontier-cap", 1 << 20)?;
    let park_cap = cap("--park-cap", 1 << 21)?;
    // `--hook-ms N`: hook lines with the current picks every N ms (`Options::hook_every`), for hosts that stop the
    // search from outside (the browser runner).
    let hook_every = match flag(args, "--hook-ms") {
        Some(v) => v.parse::<f64>().map_err(|_| "--hook-ms needs milliseconds")? / 1e3,
        None => 0.0,
    };
    let differ = if alternates { Some(std::sync::Arc::new(solver::differ::Differ::new(&prepared.model.mounts, &legality)?)) } else { None };
    let opts = Options { differ, apart: None, threads, seconds, dive_depth: dive, progress_every, stop, resume, open: None, stop_after, hook_every, block_end, symmetry, packages,
        max_only: priceless || objective.max_only() || request.max_only, first: false, frontier_cap, park_cap, propose: !args.iter().any(|a| a == "--no-propose"),
        tune_budget: flag(args, "--tune-budget").map_or(Ok(8_000), |v| v.parse::<u64>().map_err(|_| "--tune-budget needs a count"))? };
    let mut quick_rows: (Vec<Value>, bool) = (Vec::new(), false);
    let (mut out, quick_json) = match &request.quick {
        None => (Search::new(&prepared, &bounder, &legality, opts).run()?, Value::Null),
        Some(q) => {
            // Max goes first; alternates get at least a quarter of the time.
            let own = Options { seconds: opts.seconds * if quick_alternates.is_some() { 0.75 } else { 1.0 }, ..opts.clone() };
            let begun = std::time::Instant::now();
            let (mut steady, mut alternates_steady, mut carry) = (None, Vec::new(), Carry::default());
            let any = bounder.eval.limits.stats.iter().find(|s| s.id == q.stat).map(|s| s.limit);
            let (mut out, limit, below) = if q.trade {
                trade_search(&prepared, &mut bounder, &legality, own, q, &evaluator, budget, None, &mut steady, &mut carry, Some("Max"))?
            } else if q.single {
                single_search(&prepared, &mut bounder, &legality, own, q, &evaluator, budget)?
            } else {
                quick_search(&prepared, &mut bounder, &legality, own, q)?
            };
            if q.trade && out.proven[0] {
                held_line(&opts, "Max", out.max.as_ref(), steady);
            }
            if let (true, Some(any), true) = (q.trade && q.tiers.is_some(), any, out.proven[0]) {
                let seconds = if opts.seconds > 0.0 { (opts.seconds - begun.elapsed().as_secs_f64()).max(0.01) } else { 0.0 };
                steady = Some(trade_tiers(&prepared, &mut bounder, &legality, Options { seconds, ..opts.clone() }, q, &evaluator, (any, below), &mut out)? && steady == Some(true));
            } else if q.trade && q.tiers.is_some() {
                out.proven = [false; 3];
            }
            if q.trade && q.apart && out.proven[0] {
                let seconds = if opts.seconds > 0.0 { (opts.seconds - begun.elapsed().as_secs_f64()).max(0.01) } else { 0.0 };
                let (gone, order) = apart_plan.as_ref().ok_or("alternates need their plan")?;
                let mut legality = Legality::new(&prepared.model.mounts)?;
                legality.settle();
                if !gone.is_empty() {
                    legality.forbid(gone);
                }
                // A slot all of whose choices Max's search dropped is not in the order: it goes right after its host.
                let at = |path: &str| order.iter().position(|x| x == path);
                let mut own: Vec<usize> = (0..legality.groups.len()).collect();
                own.sort_by_key(|&g| {
                    let path = legality.groups[g].path.as_str();
                    let host = path.match_indices('/').rev().find_map(|(end, _)| at(&path[..end]));
                    at(path).map_or((host.map_or(0, |h| h + 1), 0, path.len()), |k| (k + 1, 1, 0))
                });
                legality.reorder(&own);
                let (symmetry, packages) = reduce(&legality, true);
                bounder.eval.limits = limits.clone();
                eprintln!("alternates: prepared {:.1} s", begun.elapsed().as_secs_f64());
                alternates_steady = trade_alternates(&prepared, &mut bounder, &legality, Options { seconds, symmetry, packages, dive_depth: legality.groups.len() / 2, ..opts.clone() }, q, &evaluator, budget, &mut out, &mut carry)?;
            }
            limits = bounder.eval.limits.clone();
            if let (Some(a), Some(max)) = (quick_alternates, &out.max) {
                let seconds = if opts.seconds > 0.0 { (opts.seconds - begun.elapsed().as_secs_f64()).max(0.01) } else { 0.0 };
                let differ = solver::differ::Differ::new(&prepared.model.mounts, &legality)?;
                // The least recoil of an alternate is free of the pace and the default sway limits (the user's own stay).
                // Its own tables: any limit, however loose, makes every part that writes the stat count as a loss input.
                let mut own = limits.clone();
                own.recoil_max = None;
                own.stats.retain(|s| s.minimum || s.id != q.stat && !a.limits.iter().any(|(id, _)| *id == s.id));
                let free = Bounder::new(&prepared, &legality, evaluator(own, objective.clone())?, budget)?;
                quick_rows = quick_alternates_search(&prepared, &mut bounder, &free, &legality, Options { seconds, ..opts }, q, a, differ, (max, out.proven[0]))?;
            }
            (out, json!({"stat": q.stat, "limit": limit, "none_below": below, "alternates_complete": quick_rows.1, "steadiest": steady, "alternates_steadiest": alternates_steady}))
        }
    };
    let checkpoint = match (flag(args, "--checkpoint"), out.saved.take()) {
        (Some(file), Some(state)) => {
            let mut body = identity.clone();
            body["kind"] = json!("rust-checkpoint");
            body["version"] = json!(1);
            body["state"] = serde_json::to_value(&state).map_err(|e| e.to_string())?;
            // Write then rename: a kill mid-write must not destroy a checkpoint this run resumed from.
            let temp = format!("{file}.tmp");
            std::fs::write(&temp, serde_json::to_string(&body).map_err(|e| e.to_string())?)
                .and_then(|_| std::fs::rename(&temp, file)).map_err(|e| format!("--checkpoint {file}: {e}"))?;
            eprintln!("checkpoint {file}: phase {}, {} open and {} parked nodes", state.stage, state.frontier.len(), state.parked.len());
            Some(file.to_string())
        }
        _ => None,
    };
    let label = |proven: bool| if proven { "certified" } else { "best_found" };
    let top = alternates || request.quick.as_ref().is_some_and(|q| q.trade && q.apart);
    let mut results = Vec::new();
    for (name, row, proven) in solver::search::labels(top).into_iter().zip([&out.max, &out.min, &out.balanced]).zip(out.proven).map(|((n, r), p)| (n, r, p)) {
        if let Some(r) = row {
            let mut j = row_json(&prepared, r);
            if limits.any() {
                // The witness's constrained values, for native replay.
                let (detailed, stats) = constrained_values(&prepared, &limits, &r.config, &r.tunes)?;
                j["detailedValues"] = detailed;
                j["stats"] = stats;
            }
            if priceless {
                j["cost"] = Value::Null;
            }
            j["label"] = json!(name);
            j["status"] = json!(label(proven));
            results.push(j);
        }
    }
    results.append(&mut quick_rows.0);
    // Per phase: its incumbent objective, the bound over its open nodes and the gap (0 when proven; null for a
    // phase that never started). Max: loss, Min: price, Balanced: merit.
    let gap = |i: usize| -> (Value, Value) {
        if out.proven[i] {
            return (Value::Null, json!(0.0));
        }
        let Some(bound) = out.open_bound[i] else { return (Value::Null, Value::Null) };
        let gap = match i {
            0 => out.max.as_ref().map(|r| r.loss - bound),
            _ if alternates => [&out.min, &out.balanced][i - 1].as_ref().map(|r| r.loss - bound),
            1 => out.min.as_ref().map(|r| r.cost - bound),
            _ => out.balanced.as_ref().map(|r| {
                let (mn, mx) = (out.min.as_ref().unwrap(), out.max.as_ref().unwrap());
                let slope = (mx.score() - mn.score()) / (mx.cost - mn.cost);
                bound - (r.score() - mn.score() - slope * (r.cost - mn.cost))
            }),
        };
        (json!(bound), gap.map_or(Value::Null, |g| json!(g.max(0.0))))
    };
    let phase_names = if top { ["maximum", "alternate1", "alternate2"] } else { ["maximum", "minimum", "balanced"] };
    let phases: Vec<Value> = phase_names.iter().zip(&out.stats).zip(out.proven).enumerate()
        .map(|(i, ((name, s), proven))| {
            let (bound, gap) = gap(i);
            json!({"phase": name, "ms": s.ms, "nodes": s.nodes, "layouts": s.layouts, "parked": s.parked, "proven": proven,
                "bound": bound, "gap": gap})
        })
        .collect();
    let all = out.proven.iter().all(|&x| x);
    let result = json!({"solver": "rust", "stamp": {"schema": stamp.schema, "runtime_hash": stamp.runtime_hash,
        "data_version": stamp.data_version, "data_hash": stamp.data_hash},
        "weapon_id": prepared.model.weapon_id, "mode": prepared.model.mode, "weights": request.weights,
        "stat_limits": request.stat_limits, "ignored_stat_limits": ignored_limits,
        "minimum_stats": request.minimum_stats.iter().map(|(k, v)| (k.clone(), json!(v))).collect::<serde_json::Map<_, _>>(),
        "pattern_max": request.pattern_max, "recoil_max": request.recoil_max, "quick": quick_json,
        "proven": {phase_names[0]: out.proven[0], phase_names[1]: out.proven[1], phase_names[2]: out.proven[2]},
        "search_complete": all, "interrupted": out.interrupted, "resumed": resumed, "checkpoint": checkpoint,
        "max_lower_bound": out.max_lower, "results": results, "phases": phases,
        "frontier": {"open": out.open_nodes, "parked": out.parked_nodes, "peak": out.frontier_peak},
        "stats": {"threads": threads, "nodes": out.total_nodes, "symmetry_cuts": out.symmetry_cuts, "patch_packages": package_json,
            "package_cuts": out.package_cuts, "package_leaf_cuts": out.package_leaf_cuts, "symmetry_classes": classes_json, "dominated_choices": dominated, "frontier_peak": out.frontier_peak, "tune_leaves": out.tune_leaves,
            "tune_bounds": out.tune_bounds, "pinned_tunings": out.pinned_tunings, "proposals": out.proposals, "deferrals": out.deferrals, "elapsed_ms": out.elapsed_ms, "prepare_ms": prep_ms,
            "table_cells": bounder.table_cells(), "budget_levels": bounder.levels.count, "decision_groups": legality.groups.len()}});
    println!("{}", serde_json::to_string(&result).map_err(|e| e.to_string())?);
    Ok(if all { 0 } else { 2 })
}

/// The quick build: bisect the stat's limit between the least value a build was found at and the greatest limit proven to
/// have none, each step stopping at its first build; then the lowest recoil at the least value found, as far as time
/// allows. The final row is proven when nothing below value / precision fits. Returns (outcome, final limit, greatest
/// limit proven empty). Tables and pins hold no limit value, so every step shares one `Bounder`.
fn quick_search(p: &Prepared, b: &mut Bounder, legality: &Legality, opts: Options, q: &QuickSpec) -> Result<(solver::search::Outcome, f64, f64), String> {
    let i = b.eval.limits.stats.iter().position(|s| s.id == q.stat && !s.minimum).ok_or("quick needs a stat limit on its stat, lower is better")?;
    if !(q.precision > 1.0) || !opts.max_only || b.eval.limits.recoil_max.is_none() || opts.resume.is_some() {
        return Err("quick needs max_only, a recoil cap and a precision above 1, and cannot resume".into());
    }
    let label = opts.apart.as_ref().map_or("Max", |a| ["Alternate 1", "Alternate 2"][a.from.len() - 1]);
    let started = std::time::Instant::now();
    let left = || if opts.seconds > 0.0 { opts.seconds - started.elapsed().as_secs_f64() } else { f64::INFINITY };
    let over = || STOP_ASKED.load(AtomicOrdering::SeqCst) || left() <= 0.0;
    let step = |b: &Bounder, first: bool, share: f64, resume: Option<solver::search::Saved>| {
        let seconds = if opts.seconds > 0.0 { (opts.seconds * share).min(left()).max(0.01) } else { 0.0 };
        Search::new(p, b, legality, Options { first, seconds, resume, ..opts.clone() }).run()
    };
    let mut value = b.eval.limits.stats[i].limit;
    let (mut below, mut best, mut open, mut steps) = (0.0f64, None, None, 0);
    // Relative slack for the division by the precision; far below what it promises.
    let reach = q.precision * (1.0 + 1e-12);
    // Each step proves that nothing fits at value / precision, or finds a build there, which `quicken` takes as far as it
    // can. The limit only tightens, so the next step continues with the nodes still open.
    while value > below * reach && !over() {
        // First a short look just below the build at hand: a slightly faster one makes the proof much smaller. The
        // proof's limit is lower, so it continues with the nodes the look leaves open.
        let mut out = None;
        let looks = [(1.0 + (q.precision - 1.0) * 0.4, 0.1), (q.precision, 1.0)];
        for &(precision, share) in if q.pairs { &looks[..] } else { &looks[1..] } {
            let limit = value / precision;
            b.eval.set_limit(i, limit);
            let mut o = step(b, true, share, open.take())?;
            open = o.saved.take().map(solver::search::Saved::tighter);
            clear_own_stop(&opts);
            eprintln!("quick {label}: limit {limit:.3} found {} proven {} {} nodes {:.1} s", o.max.is_some(), o.proven[0], o.total_nodes, started.elapsed().as_secs_f64());
            if o.max.is_none() && o.proven[0] {
                below = limit;
            }
            let done = o.max.is_some() || o.proven[0] || over();
            out = Some(o);
            if done {
                break;
            }
        }
        let mut out = out.ok_or("no quick step ran")?;
        let Some(row) = out.max.take() else { break };
        value = limited_value(p, b, i, &row)?;
        let (row, faster) = solver::search::quicken(p, b, legality, &opts, i, row, value, &|b, r| limited_value(p, b, i, r), &over, q.pairs)?;
        value = faster;
        eprintln!("quick {label}: quickened to {value:.3} {:.1} s", started.elapsed().as_secs_f64());
        if opts.hook_every > 0.0 {
            println!("{}", json!({"found": solver::search::row_json(&row), "label": label}));
        }
        out.max = Some(row);
        best = Some(out);
        steps += 1;
        if opts.stop_after.is_some_and(|(phase, n)| phase == 4 && steps >= n) {
            STOP_ASKED.store(true, AtomicOrdering::SeqCst);
        }
    }
    b.eval.set_limit(i, value);
    let tight = value <= below * reach;
    let best_found = best.is_some();
    let mut out = match best {
        Some(found) if over() => found,
        found => {
            // Less recoil at this pace is a bonus outside the claim: it must not take the alternates' time.
            let last = step(b, false, if best_found { 0.05 } else { 1.0 }, None)?;
            eprintln!("quick {label}: least recoil {:?} proven {} {} nodes {:.1} s", last.max.as_ref().map(|r| r.loss), last.proven[0], last.total_nodes, started.elapsed().as_secs_f64());
            match found {
                Some(f) if last.max.as_ref().is_none_or(|r| r.loss > f.max.as_ref().unwrap().loss) => f,
                _ => last,
            }
        }
    };
    out.proven[0] = tight && out.max.is_some();
    Ok((out, value, below))
}

/// The build with the least `q.stat` within the money, recoil and stat limits, then the least recoil, from one search. The
/// stat is a Custom list's first entry, perceived recoil its second, and the best value found so far is the stat's limit
/// (`Evaluator::best_so_far`). A first build comes from `Options::first` and `quicken`. Returns as `quick_search`; the
/// row carries Lowest Recoil's loss and handling.
fn single_search(p: &Prepared, b: &mut Bounder, legality: &Legality, opts: Options, q: &QuickSpec,
    evaluator: &dyn Fn(Limits, solver::objective::Objective) -> Result<Evaluator, String>, budget: f64) -> Result<(solver::search::Outcome, f64, f64), String> {
    let i = b.eval.limits.stats.iter().position(|s| s.id == q.stat && !s.minimum).ok_or("quick needs a stat limit on its stat, lower is better")?;
    if !opts.max_only || b.eval.limits.recoil_max.is_none() || opts.resume.is_some() || q.alternates.is_some() || b.eval.weights != solver::scorer::default_weights(&p.model.perceived) {
        return Err("one search needs max_only, a recoil cap and the default weights, and has no alternates or resume".into());
    }
    let started = std::time::Instant::now();
    let left = || if opts.seconds > 0.0 { (opts.seconds - started.elapsed().as_secs_f64()).max(0.01) } else { 0.0 };
    let over = || STOP_ASKED.load(AtomicOrdering::SeqCst) || opts.seconds > 0.0 && started.elapsed().as_secs_f64() >= opts.seconds;
    let mut value = b.eval.limits.stats[i].limit;
    let mut first = Search::new(p, b, legality, Options { first: true, ..opts.clone() }).run()?;
    clear_own_stop(&opts);
    let Some(row) = first.max.take() else {
        let below = if first.proven[0] { value } else { 0.0 };
        first.proven[0] = false;
        return Ok((first, value, below));
    };
    value = limited_value(p, b, i, &row)?;
    let (seed, faster) = solver::search::quicken(p, b, legality, &opts, i, row, value, &|b, r| limited_value(p, b, i, r), &over, q.pairs)?;
    value = faster;
    eprintln!("single: first build {value:.4} {:.1} s", started.elapsed().as_secs_f64());
    b.eval.set_limit(i, value);
    let list = ["perceivedRecoil", &q.stat].map(|stat| solver::objective::TermSpec { stat: stat.into(), direction: "lower".into() });
    let goal = solver::objective::Objective::parse(p, &[list[1].clone(), list[0].clone()])?;
    let stock = goal.stock_primary;
    let mut eval = evaluator(b.eval.limits.clone(), goal)?;
    eval.best_so_far = Some(solver::boxeval::BestSoFar { stat: i, goal: Arc::new(std::sync::atomic::AtomicU64::new(value.to_bits())), loss_floor: None, precision: 1.0, line: None });
    let one = Bounder::new(p, legality, eval, budget)?;
    let mut out = Search::new(p, &one, legality, Options { first: false, seconds: left(), ..opts.clone() }).run()?;
    // The least goal value of any node still open; rounded down past the scaling to a loss.
    let open = out.open_bound[0].map(|loss| loss * stock / 100.0 * (1.0 - 1e-12));
    let row = match out.max.take() {
        Some(r) => {
            value = r.tail.values()[0];
            let (mounted, _) = p.graph.mount(&p.model.mounts, &r.config)?;
            let (loss, tail) = b.exact_unlimited(p, &mounted, &r.tunes)?.ok_or("the found build cannot be scored")?;
            solver::tune::Row { loss, tail, ..r }
        }
        // The first build meets every limit the search had, so a finished search returns a row.
        None if out.proven[0] => return Err("one search lost its first build".into()),
        None => seed,
    };
    b.eval.set_limit(i, value);
    let below = if out.proven[0] { value } else { open.unwrap_or(0.0).min(value) };
    eprintln!("single: {value:.4} proven {} none below {below:.4} {} nodes {:.1} s", out.proven[0], out.total_nodes, started.elapsed().as_secs_f64());
    out.max = Some(row);
    Ok((out, value, below))
}

/// `trade_search` closes in on the best trade to this factor (then, below it, to `QuickSpec::precision` in one search).
const TRADE_STEP: f64 = 1.01;
/// `trade_search` stops at a build whose felt recoil is proven within this factor of the steadiest's.
const STEADY_STEP: f64 = 0.99;
/// It leaves out steadier builds whose trade misses the slack by less than this factor: a proof up to the exact threshold
/// tunes builds that miss it by a hair for a minute (M16A4 with a sight).
const STEADY_PRECISION: f64 = 1.002;
/// Within a question for one build, goals count as lower from this factor on: speed only.
const GOAL_PRECISION: f64 = 1.002;
/// The first bold goal is halfway (in ln) to this share of the first build's, and the nodes one may take: speed only.
const BOLDEST: f64 = 0.5;
const BOLD_NODES: u64 = 500;
/// The first goal asked of an alternate is this much above the greatest one proven to have no build: speed only.
const FIRST_REACH: f64 = 1.2;
/// Balanced is certified when no price between Min's and Max's has a build that does better by over 3% of its trade.
const TIER_PRECISION: f64 = 1.03;

/// What one `trade_search` leaves the next over some of the same builds: true of all of them, so of any part of them.
#[derive(Default)]
struct Carry {
    /// No build has less recoil, and none a lower goal.
    foot: f64,
    none: f64,
    /// Builds found within the limits, with their stat.
    seen: Vec<(solver::tune::Row, f64)>,
    /// The bounds of the trade, their goal and the tree: only for a search of the same decisions.
    bounds: Option<(Bounder, Arc<std::sync::atomic::AtomicU64>, solver::search::Tree)>,
}

/// The build with the least felt recoil times `q.stat` within the limits, then the least recoil (exact at `q.precision` 1):
/// a first build, then searches over all recoils from a proven foot to the cap, each for a
/// build at one goal, until the best build and the proof are within the precision. With `q.steady`, the tie-break after it.
/// `known`: a proven trade with at least this budget whose build costs no more than it, to start from. `show`: print each
/// better build, for hosts that stop the search from outside.
/// Returns the outcome, that build's stat and the greatest goal value proven to have no build below it. The row carries
/// Lowest Recoil's loss and handling.
fn trade_search(p: &Prepared, b: &mut Bounder, legality: &Legality, opts: Options, q: &QuickSpec,
    evaluator: &dyn Fn(Limits, solver::objective::Objective) -> Result<Evaluator, String>, budget: f64, known: Option<(solver::search::Outcome, f64, f64)>, steady: &mut Option<bool>, carry: &mut Carry, show: Option<&str>) -> Result<(solver::search::Outcome, f64, f64), String> {
    let i = b.eval.limits.stats.iter().position(|s| s.id == q.stat && !s.minimum).ok_or("quick needs a stat limit on its stat, lower is better")?;
    let cap = b.eval.limits.recoil_max.ok_or("a trade needs a recoil cap")?;
    if !(q.precision >= 1.0) || !opts.max_only || opts.resume.is_some() || q.alternates.is_some() || b.eval.weights != solver::scorer::default_weights(&p.model.perceived) {
        return Err("a trade needs a precision of at least 1, max_only and the default weights, and has no alternates or resume".into());
    }
    let started = std::time::Instant::now();
    let left = || if opts.seconds > 0.0 { (opts.seconds - started.elapsed().as_secs_f64()).max(0.01) } else { 0.0 };
    let over = || STOP_ASKED.load(AtomicOrdering::SeqCst) || opts.seconds > 0.0 && started.elapsed().as_secs_f64() >= opts.seconds;
    let any = b.eval.limits.stats[i].limit;
    // A first build, and a recoil no build is below: the foot.
    let carried = carry.foot > 0.0;
    let nearest = carry.seen.iter().filter(|(r, _)| opts.apart.as_ref().is_none_or(|a| a.takes(&p.model.mounts, &r.config)))
        .min_by(|a, b| (a.0.loss.sqrt() * a.1).total_cmp(&(b.0.loss.sqrt() * b.1))).cloned();
    let (mut out, begun) = match known {
        Some((o, value, below)) => (o, Some((value, below))),
        None if carried => (solver::search::Outcome { max_lower: carry.foot, ..Default::default() }, Some((any, carry.none))),
        None => (Search::new(p, b, legality, Options { first: true, dive_depth: 0, seconds: left(), ..opts.clone() }).run()?, None),
    };
    clear_own_stop(&opts);
    let goal_of = |loss: f64, pace: f64| loss.sqrt() * pace;
    // Every build within the limits has a goal below this.
    let ceiling = goal_of(cap, any) * 1.001;
    let mut best = match (nearest, out.max.take()) {
        (Some((row, value)), _) => Some((row, value)),
        (_, Some(row)) => {
            let value = match begun { Some((value, _)) => value, None => limited_value(p, b, i, &row)? };
            Some((row, value))
        }
        _ if carried => None,
        _ => {
            let below = if out.proven[0] { any } else { 0.0 };
            out.proven[0] = false;
            return Ok((out, any, below));
        }
    };
    let found_line = |row: &solver::tune::Row| if let (Some(label), true) = (show, opts.hook_every > 0.0) {
        println!("{}", json!({"found": solver::search::row_json(row), "label": label, "held": false}));
    };
    if let Some((row, _)) = &best { found_line(row) }
    let specs = [format!("trade:{}", q.stat), "perceivedRecoil".into()].map(|stat| solver::objective::TermSpec { stat, direction: "lower".into() });
    let goal = Arc::new(std::sync::atomic::AtomicU64::new(0));
    let mut eval = evaluator(b.eval.limits.clone(), solver::objective::Objective::parse(p, &specs)?)?;
    let stock = eval.objective.stock_primary;
    let foot_of = |o: &solver::search::Outcome, row: f64| if o.proven[0] { row } else { o.open_bound[0].unwrap_or(0.0).min(row) };
    let mut foot = if begun.is_some() { out.max_lower } else { foot_of(&out, best.as_ref().map_or(0.0, |x| x.0.loss)) };
    if begun.is_none() && foot < cap * 1e-3 {
        // The first bound says little, so find the least recoil itself.
        let least = Search::new(p, b, legality, Options { seconds: left(), ..opts.clone() }).run()?;
        clear_own_stop(&opts);
        foot = foot_of(&least, least.max.as_ref().map_or(0.0, |r| r.loss));
    }
    if !(foot > 0.0) { return Err("a trade needs a least recoil above 0".into()); }
    let foot = foot.min(cap);
    eval.best_so_far = Some(solver::boxeval::BestSoFar { stat: i, goal: goal.clone(), loss_floor: Some(foot), precision: GOAL_PRECISION, line: None });
    let (mut one, goal, mut tree) = match carry.bounds.take() {
        Some(kept) => kept,
        None => (Bounder::new(p, legality, eval, budget)?, goal, Default::default()),
    };
    eprintln!("trade: least recoil at least {foot:.4}, first goal {:.4} {:.1} s", best.as_ref().map_or(ceiling, |x| goal_of(x.0.loss, x.1)), started.elapsed().as_secs_f64());
    // A found build with Lowest Recoil's own loss and handling, and its stat.
    let rescored = |b: &Bounder, r: solver::tune::Row| -> Result<(solver::tune::Row, f64), String> {
        let (mounted, _) = p.graph.mount(&p.model.mounts, &r.config)?;
        let (loss, tail) = b.exact_unlimited(p, &mounted, &r.tunes)?.ok_or("the found build cannot be scored")?;
        let r = solver::tune::Row { loss, tail, ..r };
        let value = limited_value(p, b, i, &r)?;
        Ok((r, value))
    };
    // `tree`: what every question so far has shown, so none is asked twice. One from a better result helps only when that
    // search settled this trade too: else the goals are higher, and nearly every closed branch opens again.
    if best.as_ref().is_none_or(|x| carry.none < goal_of(x.0.loss, x.1) / TRADE_STEP * (1.0 - 1e-12)) {
        tree = solver::search::Tree::default();
    }
    // Builds at or below a goal: `first` ends at the first one, else the search ends with the best. The outcome is the
    // search's own, None when a leap found the build. `most`: give up after so many nodes.
    let mut search = |one: &mut Bounder, cap: f64, from: f64, precision: f64, first: bool, seconds: f64, most: Option<u64>| {
        clear_own_stop(&opts);
        one.eval.limits.recoil_max = Some(cap);
        let shared = one.eval.best_so_far.as_mut().unwrap();
        (shared.precision, shared.loss_floor) = (precision, Some(foot.min(cap)));
        goal.store(from.to_bits(), AtomicOrdering::Relaxed);
        let cutoff = one.eval.best_so_far.as_ref().unwrap().goal();
        if tree.is_empty() {
            // Once the tree has branches, the one with the most room finds a build sooner than a leap from an empty weapon.
            if first {
                if let Some(r) = solver::search::leap(p, one, legality, opts.apart.clone(), &over)? {
                    return Ok((Some(r), None));
                }
            }
            tree.tell(0.0, 0.0, (vec![Search::root(legality)], Vec::new()));
        }
        // A search for the best lowers its goal as it goes, so it leaves the tree as it was. An exact one starts from the root:
        // the others may close a build that ties to the last bit (`Bounder::alike`).
        let open = if first { Some(tree.ask(cap, cutoff)) } else if precision > 1.0 { Some(tree.clone().ask(cap, cutoff)) } else { None };
        let mut o = Search::new(p, one, legality, Options { first, seconds, open, stop_after: most.map(|n| (0, n)).or(opts.stop_after), ..opts.clone() }).run()?;
        // Diagnostic (`ACCEL_CHECK_TREE`): what the tree proves empty, a search from the root must find empty too.
        if first && o.proven[0] && o.max.is_none() && std::env::var_os("ACCEL_CHECK_TREE").is_some() {
            let again = Search::new(p, one, legality, Options { first, seconds: 0.0, ..opts.clone() }).run()?;
            clear_own_stop(&opts);
            eprintln!("tree check: {}", again.max.as_ref().map_or("empty".into(), |r| format!("TREE VIOLATION cap {cap} goal {cutoff}: a build with loss {}", r.loss)));
        }
        if first {
            tree.tell(cap, cutoff, std::mem::take(&mut o.branches));
        }
        Ok::<_, String>((o.max.take(), Some(o)))
    };
    // Ask for a build at a lower goal until there is provably none a step below the best. Bold goals first, by halving what
    // is left down to `low`: one far out of reach is refuted at once, and one in reach skips the builds between.
    let mut nodes = out.total_nodes;
    let mut none = begun.map_or(0.0, |x| x.1);
    let wide = q.precision.max(TRADE_STEP);
    // No build that differs enough was seen: ask ever further above what is proven to have none.
    let mut reach = FIRST_REACH;
    while best.is_none() && !over() && none < ceiling {
        let aim = (none * reach).min(ceiling);
        reach *= reach;
        let (found, o) = search(&mut one, cap, aim * GOAL_PRECISION, GOAL_PRECISION, true, left(), None)?;
        if o.as_ref().is_some_and(|o| o.proven[0] && o.max.is_none()) && found.is_none() {
            none = aim;
        }
        nodes += o.map_or(0, |o| o.total_nodes);
        best = found.map(|r| rescored(b, r)).transpose()?;
        eprintln!("trade: first at most {aim:.3}: {} {nodes} nodes {:.1} s", if best.is_some() { "found" } else { "none" }, started.elapsed().as_secs_f64());
    }
    let Some((mut best, mut value)) = best else {
        out.interrupted = none < ceiling;
        clear_own_stop(&opts);
        return Ok((out, any, if none < ceiling { 0.0 } else { any }));
    };
    found_line(&best);
    let mut seen = vec![(best.clone(), value)];
    let mut low = goal_of(best.loss, value) * if begun.is_none() { BOLDEST } else { 1.0 };
    if carried {
        low = none;
    }
    while !over() {
        let high = goal_of(best.loss, value);
        if none >= high / wide * (1.0 - 1e-12) {
            break;
        }
        let bold = low * wide * wide < high;
        let aim = if bold { (low * high).sqrt() } else { high / wide };
        let (found, o) = search(&mut one, cap, aim * GOAL_PRECISION, GOAL_PRECISION, true, left(), bold.then_some(BOLD_NODES))?;
        let empty = o.as_ref().is_some_and(|o| o.proven[0]);
        if let Some(o) = o {
            nodes += o.total_nodes;
            out = o;
        }
        let result = if let Some(r) = found {
            (best, value) = rescored(b, r)?;
            found_line(&best);
            seen.push((best.clone(), value));
            "found"
        } else {
            low = low.max(aim);
            if empty { none = none.max(aim); "none" } else { "open" }
        };
        eprintln!("trade: at most {aim:.3}: {result} {nodes} nodes {:.1} s", started.elapsed().as_secs_f64());
    }
    if q.precision < wide && !over() {
        let own = goal_of(best.loss, value);
        let (found, o) = search(&mut one, cap, own, q.precision, false, left(), None)?;
        out = o.expect("only a first build leaps");
        nodes += out.total_nodes;
        if let Some(r) = found {
            let got = r.tail.values()[0];
            let (r, pace) = rescored(b, r)?;
            // Equal goals: recoil, then price, as inside the search; Lowest Recoil's handling does not count.
            let tied = solver::tune::Row { tail: best.tail, ..r.clone() };
            if got < own || got == own && solver::tune::compare_rows(&tied, &best) == std::cmp::Ordering::Less {
                (best, value) = (r, pace);
            }
        }
        if out.proven[0] {
            none = goal_of(best.loss, value) / q.precision;
        } else if let Some(loss) = out.open_bound[0] {
            none = none.max(loss * stock / 100.0 * (1.0 - 1e-12));
        }
    }
    clear_own_stop(&opts);
    // `Bounder::alike`: a build may miss the cutoff by the rounding of a float sum.
    let below = none.min(goal_of(best.loss, value)) * if q.precision > 1.0 { 1.0 - 1e-12 } else { 1.0 };
    // The last search may have stopped at a build, so its own claims do not count.
    out.proven = [below >= goal_of(best.loss, value) / q.precision * (1.0 - 1e-11); 3];
    out.interrupted = !out.proven[0];
    (out.total_nodes, out.max_lower) = (nodes, foot);
    eprintln!("trade: proven {} goal {:.4} {} nodes {:.1} s", out.proven[0], goal_of(best.loss, value), out.total_nodes, started.elapsed().as_secs_f64());
    if let Some(s) = q.steady.as_ref().filter(|_| out.proven[0]) {
        // The least recoil among the builds that trade at least `most` well, to 1% of felt recoil, by halving: each cap has a
        // build that good, or provably none. `none`: the greatest cap without one.
        let most = goal_of(best.loss, value) * s.slack;
        let mut proven = true;
        while best.loss > s.floor {
            if over() {
                proven = false;
                break;
            }
            // Each cap is tighter than the last, so what one closes stays closed.
            let cap = best.loss * STEADY_STEP * STEADY_STEP;
            let (found, o) = search(&mut one, cap, most, STEADY_PRECISION, true, left(), None)?;
            let result = if let Some(r) = found {
                (best, value) = rescored(b, r)?;
                found_line(&best);
                seen.push((best.clone(), value));
                "found"
            } else if o.is_some_and(|o| o.proven[0]) {
                "none"
            } else {
                "open"
            };
            eprintln!("steady: at most {:.3} felt: {result} {:.1} s", cap.sqrt(), started.elapsed().as_secs_f64());
            if result == "none" {
                break;
            }
        }
        // The first build found there is any that trades well enough: the best trade no less steady.
        if !over() {
            let own = goal_of(best.loss, value);
            if let Some(r) = search(&mut one, best.loss, own, q.precision, false, left(), None)?.0 {
                (best, value) = rescored(b, r)?;
            }
        }
        clear_own_stop(&opts);
        eprintln!("steady: proven {proven} felt {:.3} goal {:.4} {:.1} s", best.loss.sqrt(), goal_of(best.loss, value), started.elapsed().as_secs_f64());
        *steady = Some(proven);
    }
    b.eval.set_limit(i, value);
    (carry.foot, carry.none, carry.bounds) = (foot, below, Some((one, goal, tree)));
    carry.seen.append(&mut seen);
    out.max = Some(best);
    Ok((out, value, below))
}

/// A finished result of a trade: a stop keeps it as it is (builder/wasm-solver.mjs).
fn held_line(opts: &Options, label: &str, row: Option<&solver::tune::Row>, steady: Option<bool>) {
    if let (Some(row), true) = (row, opts.hook_every > 0.0) {
        let mut j = solver::search::row_json(row);
        (j["status"], j["steadiest"]) = (json!("certified"), json!(steady == Some(true)));
        println!("{}", json!({"found": j, "label": label, "held": true}));
    }
}

/// All-Round's alternates (Operations), up to two, in the places of Min and Balanced: each what the preset picks among the builds
/// that differ enough from every better result (`Options::apart`); proof in `pruning_proofs.md`, "All-Round alternates". `carry`:
/// what Max's search left. Returns whether each one's tie-break is proven.
#[allow(clippy::too_many_arguments)]
fn trade_alternates(p: &Prepared, b: &mut Bounder, legality: &Legality, opts: Options, q: &QuickSpec,
    evaluator: &dyn Fn(Limits, solver::objective::Objective) -> Result<Evaluator, String>, budget: f64, out: &mut solver::search::Outcome, carry: &mut Carry) -> Result<Vec<bool>, String> {
    let started = std::time::Instant::now();
    let i = b.eval.limits.stats.iter().position(|s| s.id == q.stat && !s.minimum).ok_or("quick needs a stat limit on its stat")?;
    let any = b.eval.limits.stats[i].limit;
    let differ = || solver::differ::Differ::new(&p.model.mounts, legality);
    let mut from = vec![differ()?.known_signature(&p.model.mounts, &out.max.as_ref().ok_or("alternates need Max")?.config)?];
    let mut steadiest = Vec::new();
    (out.proven, out.interrupted) = ([true, false, false], true);
    // `b` only scores builds. Max's bounds are over other decisions.
    carry.bounds = None;
    for place in 1..3 {
        let left = if opts.seconds > 0.0 { opts.seconds - started.elapsed().as_secs_f64() } else { 0.0 };
        if STOP_ASKED.load(AtomicOrdering::SeqCst) || opts.seconds > 0.0 && left <= 0.01 {
            return Ok(steadiest);
        }
        let label = solver::search::labels(true)[place];
        // An open first alternate leaves the second open too, so the first gets most of the time.
        let seconds = if place == 1 { 0.8 * left } else { left };
        let apart = Some(Arc::new(solver::differ::Apart { differ: differ()?, from: from.clone() }));
        b.eval.set_limit(i, any);
        let mut steady = None;
        let (o, _, below) = trade_search(p, b, legality, Options { apart, seconds, ..opts.clone() }, q, evaluator, budget, None, &mut steady, carry, Some(label))?;
        eprintln!("alternates: {label} {:.1} s", started.elapsed().as_secs_f64());
        out.total_nodes += o.total_nodes;
        out.proven[place] = o.proven[0];
        let Some(row) = o.max else {
            if below >= any {
                // Nothing differs enough, so a later place is empty too.
                out.proven = [true; 3];
                out.interrupted = false;
            }
            return Ok(steadiest);
        };
        from.push(differ()?.config_signature(&row.config));
        steadiest.push(steady == Some(true));
        if o.proven[0] {
            held_line(&opts, label, Some(&row), steady);
        }
        *(if place == 1 { &mut out.min } else { &mut out.balanced }) = Some(row);
        if !o.proven[0] {
            return Ok(steadiest);
        }
    }
    out.interrupted = false;
    Ok(steadiest)
}

/// All-Round's Min and Balanced (Detonation), added to the proven `out.max`; proof in `pruning_proofs.md`, "All-Round by price".
/// Min: what the preset picks at the lowest price any build within the limits and `q.tiers` has. Balanced: what it picks at the price
/// between Min's and Max's where the best trade is furthest below the straight line between them, trades compared to
/// `TIER_PRECISION`. Returns whether every tie-break is proven.
#[allow(clippy::too_many_arguments)]
fn trade_tiers(p: &Prepared, b: &mut Bounder, legality: &Legality, opts: Options, q: &QuickSpec,
    evaluator: &dyn Fn(Limits, solver::objective::Objective) -> Result<Evaluator, String>, (any, max_below): (f64, f64), out: &mut solver::search::Outcome) -> Result<bool, String> {
    let started = std::time::Instant::now();
    let left = || if opts.seconds > 0.0 { (opts.seconds - started.elapsed().as_secs_f64()).max(0.01) } else { 0.0 };
    let over = || STOP_ASKED.load(AtomicOrdering::SeqCst) || opts.seconds > 0.0 && started.elapsed().as_secs_f64() >= opts.seconds;
    let i = b.eval.limits.stats.iter().position(|s| s.id == q.stat && !s.minimum).ok_or("quick needs a stat limit on its stat")?;
    let show = |label: &str, row: &solver::tune::Row| if opts.hook_every > 0.0 {
        // `held`: finished, so a stop keeps it (builder/wasm-solver.mjs).
        println!("{}", json!({"found": solver::search::row_json(row), "label": label, "held": true}));
    };
    let max = out.max.clone().ok_or("tiers need Max")?;
    b.eval.set_limit(i, any);
    out.proven = [true, false, false];
    out.interrupted = true;
    let limits = b.eval.limits.clone();
    // Rounded prices would skip some; Detonation's never are (`Levels`).
    if !b.levels.exact {
        return Ok(false);
    }
    let step = b.levels.step;
    // Min's own limit on the stat.
    let most = q.tiers.unwrap_or(any).min(any);
    let mut fast = limits.clone();
    fast.stats[i].limit = most;
    let at = |price: f64, limits: &Limits| Bounder::new(p, legality, evaluator(limits.clone(), solver::objective::Objective::recoil())?, price);
    // The best trade for this money: (outcome, its goal, the goal nothing is below, tie-break proven).
    let trade = QuickSpec { stat: q.stat.clone(), precision: q.precision, pairs: q.pairs, single: false, trade: true, steady: None, tiers: None, apart: false, alternates: None };
    let mut nodes = 0;
    let mut solve = |price: f64, limits: &Limits, q: &QuickSpec, known: Option<(solver::search::Outcome, f64, f64)>| -> Result<_, String> {
        let mut steady = None;
        clear_own_stop(&opts);
        let (o, value, below) = trade_search(p, &mut at(price, limits)?, legality, Options { seconds: left(), ..opts.clone() }, q, evaluator, price, known, &mut steady, &mut Carry::default(), None)?;
        clear_own_stop(&opts);
        nodes += o.total_nodes;
        let goal = o.max.as_ref().map_or(f64::INFINITY, |r| r.loss.sqrt() * value);
        Ok((o, goal, (value, below), steady == Some(true)))
    };
    // Any build Min may be, for this money.
    let any_min = |price: f64| -> Result<_, String> {
        clear_own_stop(&opts);
        let o = Search::new(p, &at(price, &fast)?, legality, Options { first: true, dive_depth: 0, seconds: left(), ..opts.clone() }).run()?;
        clear_own_stop(&opts);
        Ok(o)
    };
    // Min's price: `none` has no such build, `min` is one.
    let (mut none, mut min) = (-step, max.clone());
    if limited_value(p, b, i, &max)? > most {
        let o = any_min(max.cost)?;
        match o.max {
            Some(row) => min = row,
            None => {
                // Without a Min there is no line for Balanced either.
                out.proven = [true, o.proven[0], o.proven[0]];
                out.interrupted = !o.proven[0];
                return Ok(o.proven[0]);
            }
        }
    }
    while min.cost - none > step * 1.5 {
        if over() {
            if min.cost < max.cost { out.min = Some(min) }
            return Ok(false);
        }
        let price = none + ((min.cost - none) / step / 2.0).floor() * step;
        let o = any_min(price)?;
        match o.max {
            Some(row) => min = row,
            None if o.proven[0] => none = price,
            None => continue,
        }
    }
    eprintln!("tiers: Min costs {} {:.1} s", min.cost, started.elapsed().as_secs_f64());
    if min.cost >= max.cost {
        out.proven = [true; 3];
        out.interrupted = false;
        return Ok(true);
    }
    let (o, picked, (_, min_below), mut steady) = solve(min.cost, &fast, q, None)?;
    out.proven[1] = o.proven[0];
    let min = o.max.unwrap_or(min);
    show("Min", &min);
    let from = min.cost;
    out.min = Some(min);
    if !out.proven[1] {
        return Ok(false);
    }
    // Balanced: the line runs between the best trades, not the tie-breaks' picks. `merit` is how far a trade lies below it.
    let (min_goal, max_goal) = (min_below * q.precision, max_below * q.precision);
    let slope = (min_goal - max_goal) / (max.cost - from);
    let merit = |goal: f64, price: f64| min_goal - goal - slope * (price - from);
    let levels = ((max.cost - from) / step).round() as usize;
    let price = |level: usize| from + level as f64 * step;
    let mut best: Option<(f64, solver::tune::Row)> = None;
    let open = slope > 0.0 && levels > 1;
    // The first build's proof, while it is the best: it holds for less money too.
    let mut first = None;
    if open {
        // A strong first build, so most questions end at once: the trade falls about as one over the price.
        let near = ((((from * max.cost).sqrt() - from) / step).round() as usize).clamp(1, levels - 1);
        let (o, goal, (value, below), _) = solve(price(near), &limits, &trade, None)?;
        best = o.max.clone().map(|r| (merit(goal, r.cost), r)).filter(|(own, r)| r.cost > from && *own > 0.0);
        first = best.as_ref().filter(|_| o.proven[0]).map(|_| (o, value, below));
    }
    // A recoil no build is below, at Max's price or any lower one.
    let foot = out.max_lower;
    let specs = [format!("trade:{}", q.stat), "perceivedRecoil".into()].map(|stat| solver::objective::TermSpec { stat, direction: "lower".into() });
    // Every price at once: a dearer build needs a goal lower by the line's slope.
    let goal = Arc::new(std::sync::atomic::AtomicU64::new(0));
    let mut eval = evaluator(limits.clone(), solver::objective::Objective::parse(p, &specs)?)?;
    eval.best_so_far = Some(solver::boxeval::BestSoFar { stat: i, goal: goal.clone(), loss_floor: Some(foot), precision: 1.0, line: Some((price(1), slope / TIER_PRECISION)) });
    let one = Bounder::new(p, legality, eval, price(levels.max(2) - 1))?;
    let mut tree = solver::search::Tree::default();
    tree.tell(0.0, 0.0, (vec![Search::root(legality)], Vec::new()));
    let mut asked = 0;
    let mut settled = !open;
    while !settled && !over() {
        let beaten = best.as_ref().map_or(0.0, |b| b.0);
        // The goal that wins at the first price.
        let own = (min_goal - slope * step - beaten) / TIER_PRECISION;
        goal.store(own.to_bits(), AtomicOrdering::Relaxed);
        let cap = limits.recoil_max.ok_or("a trade needs a recoil cap")?;
        let mut o = Search::new(p, &one, legality, Options { first: true, seconds: left(), open: Some(tree.ask(cap, own)), ..opts.clone() }).run()?;
        clear_own_stop(&opts);
        asked += o.total_nodes;
        tree.tell(cap, own, std::mem::take(&mut o.branches));
        eprintln!("tiers: over {beaten:.3} of merit: {:?} {:.1} s", o.max.as_ref().map(|r| (r.cost, r.tail.values()[0])), started.elapsed().as_secs_f64());
        match o.max {
            Some(row) => {
                let own = merit(row.tail.values()[0], row.cost);
                if !(row.cost > from && own > beaten) {
                    break; // It would be asked again, so nothing is claimed.
                }
                (best, first) = (Some((own, row)), None);
            }
            None if o.proven[0] => settled = true,
            None => break,
        }
    }
    out.proven[2] = settled;
    eprintln!("tiers: line {min_goal} from {from} falls {slope} a point; best {:?}", best.as_ref().map(|b| (b.1.cost, b.0)));
    if let Some((_, row)) = best {
        // The preset's own pick at that price, unless its tie-break falls back to Min.
        let (o, goal, _, own) = solve(row.cost, &limits, q, first)?;
        let (row, own) = match o.max.filter(|r| o.proven[0] && r.cost > from && goal < picked) {
            Some(r) => (r, own),
            None => {
                let (mounted, _) = p.graph.mount(&p.model.mounts, &row.config)?;
                let (loss, tail) = b.exact_unlimited(p, &mounted, &row.tunes)?.ok_or("the found build cannot be scored")?;
                (solver::tune::Row { loss, tail, ..row }, false)
            }
        };
        steady &= own;
        show("Balanced", &row);
        out.balanced = Some(row);
    }
    out.total_nodes += nodes + asked;
    out.interrupted = !out.proven[2];
    eprintln!("tiers: proven {:?} {:.1} s", out.proven, started.elapsed().as_secs_f64());
    Ok(steady)
}

/// A row's value of the `i`th limited stat.
fn limited_value(p: &Prepared, b: &Bounder, i: usize, row: &solver::tune::Row) -> Result<f64, String> {
    let (mounted, _) = p.graph.mount(&p.model.mounts, &row.config)?;
    let state = solver::fold::evaluate(p, &mounted, &row.tunes)?;
    Ok(solver::stats::value(p, &state, &p.model.detailed_stats[b.eval.limits.stats[i].stat].value)?.num())
}

/// A quick step's own stop (first build, or its time share) must not end the next one.
fn clear_own_stop(opts: &Options) {
    opts.stop.store(STOP_ASKED.load(AtomicOrdering::SeqCst), AtomicOrdering::SeqCst);
}

/// Up to two alternates to the quick build `max` (row, proven): each time the least recoil of the builds that differ
/// enough from every build so far, then the quick build among those, capped at `loss_ratio` times that recoil. Returns
/// their rows (with the recoil cap and limits they were held to), and whether a missing one is proven not to exist.
#[allow(clippy::too_many_arguments)]
fn quick_alternates_search(p: &Prepared, b: &mut Bounder, free: &Bounder, legality: &Legality, opts: Options, q: &QuickSpec, a: &QuickAlternates,
    differ: solver::differ::Differ, max: (&solver::tune::Row, bool)) -> Result<(Vec<Value>, bool), String> {
    let at = |b: &Bounder, id: &str| b.eval.limits.stats.iter().position(|s| s.id == id && !s.minimum);
    let pace = at(b, &q.stat).ok_or("quick needs a stat limit on its stat")?;
    // A limit ignored on this weapon has no index.
    let raised: Vec<(usize, f64)> = a.limits.iter().filter_map(|(id, limit)| at(b, id).map(|i| (i, *limit))).collect();
    let started = std::time::Instant::now();
    let mut apart = solver::differ::Apart { from: vec![differ.config_signature(&max.0.config)], differ };
    let (mut rows, mut proven) = (Vec::new(), max.1);
    for label in ["Alternate 1", "Alternate 2"] {
        let left = if opts.seconds > 0.0 { opts.seconds - started.elapsed().as_secs_f64() } else { f64::INFINITY };
        if left <= 0.0 || STOP_ASKED.load(AtomicOrdering::SeqCst) {
            return Ok((rows, false));
        }
        // The second alternate is certified only when the first is, so the first may use most of the time (M249 needs 3/4);
        // within each, half goes to its least recoil.
        let share = if opts.seconds > 0.0 { if rows.is_empty() { left * 0.8 } else { left } } else { 0.0 };
        let begun = std::time::Instant::now();
        let here = Arc::new(apart);
        clear_own_stop(&opts);
        let least = Search::new(p, free, legality, Options { apart: Some(here.clone()), seconds: share / 2.0, ..opts.clone() }).run()?;
        clear_own_stop(&opts);
        eprintln!("quick {label}: least {:?} proven {} {} nodes {:.1} s", least.max.as_ref().map(|r| r.loss), least.proven[0], least.total_nodes, begun.elapsed().as_secs_f64());
        let Some(row) = least.max else { return Ok((rows, least.proven[0])) };
        for &(i, limit) in &raised {
            let own = limited_value(p, b, i, &row)?;
            b.eval.set_limit(i, limit.max(own));
        }
        let own = limited_value(p, b, pace, &row)?;
        b.eval.set_limit(pace, own);
        let cap = row.loss * a.loss_ratio;
        b.eval.limits.recoil_max = Some(cap);
        let held: serde_json::Map<String, Value> = b.eval.limits.stats.iter().map(|s| (s.id.clone(), json!(s.limit))).collect();
        let seconds = if share > 0.0 { (share - begun.elapsed().as_secs_f64()).max(0.01) } else { 0.0 };
        let (quick, _, _) = quick_search(p, b, legality, Options { apart: Some(here.clone()), seconds, ..opts.clone() }, q)?;
        clear_own_stop(&opts);
        proven &= least.proven[0] && quick.proven[0];
        let row = quick.max.unwrap_or(row);
        let mut j = row_json(p, &row);
        j["label"] = json!(label);
        j["status"] = json!(if proven { "certified" } else { "best_found" });
        j["held"] = json!({"recoil_max": cap, "limits": held});
        if opts.hook_every > 0.0 {
            println!("{}", json!({"found": j, "label": label}));
        }
        rows.push(j);
        apart = Arc::into_inner(here).ok_or("a finished search still holds its builds")?;
        let own = apart.differ.config_signature(&row.config);
        apart.from.push(own);
    }
    Ok((rows, true))
}

/// Soundness sampling (spec §9): random legal layouts and random tunings. At each, the point bound and the node
/// bound of every prefix of the layout's decisions must not exceed the exact score.
fn check_bound(p: &Prepared, legality: &Legality, b: &Bounder, dirs: &Directions, samples: usize) -> Result<i32, String> {
    let mut seed: u64 = 0x9e3779b97f4a7c15;
    let mut next = move |n: usize| -> usize {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % n as u64) as usize
    };
    let groups = legality.groups.len();
    let (mut checked, mut violations, mut prefix_checks, mut pinned_checks, mut tune_checks) = (0usize, 0usize, 0usize, 0usize, 0usize);
    let mut worst_gap = f64::INFINITY;
    let (mut loss_sum, mut gap_sum) = (0.0f64, 0.0f64);
    // Every stored hull must contain each position it stands for, in its final form. Blocks built before the joint kick
    // sums were set certified wrong M4A1 builds (2026-12-22), which random tunings almost never expose.
    for c in b.nodes.iter().flat_map(|n| &n.controls) {
        let holds = |hull: &Contrib, k: usize| hull.hull(&c.points[k]) == *hull;
        let blocks = c.distinct.chunks(solver::tune::BLOCK);
        if blocks.len() != c.blocks.len() || blocks.zip(&c.blocks).any(|(run, hull)| run.iter().any(|&k| !holds(hull, k)))
            || c.distinct.iter().any(|&k| !holds(&c.hull, k)) {
            violations += 1;
            eprintln!("HULL VIOLATION {}: a stored hull misses a position", c.tune_id);
        }
    }
    // Dominated choices (`dominance.rs`), as (group, choice, the one that replaces it), and how many swaps were tried.
    let gone = solver::dominance::dominated(&p.model, legality, b, dirs, false);
    let gone: Vec<(usize, u16, u16)> = gone.iter().enumerate().flat_map(|(g, x)| x.iter().enumerate().filter_map(move |(c, w)| Some((g, c as u16, (*w)?)))).collect();
    let mut swaps = 0;
    let mut attempts = 0usize;
    let (mut priced, mut na) = (None, 0usize);
    while checked < samples && attempts < samples * 50 {
        attempts += 1;
        // A random legal layout: each group in order takes a random choice that keeps the assignment possible.
        let mut s = legality.session();
        let mut assign = vec![solver::legal::UNDECIDED; groups];
        let mut ok = true;
        for g in 0..groups {
            let options = legality.groups[g].choices.len() + 1;
            let start = next(options);
            let mut placed = false;
            for t in 0..options {
                assign[g] = ((start + t) % options) as u16;
                s.set(&assign);
                if s.possible() {
                    placed = true;
                    break;
                }
            }
            if !placed {
                ok = false;
                break;
            }
        }
        if !ok {
            continue;
        }
        let mut config = Vec::new();
        let mut cost = 0.0;
        for (g, &c) in assign.iter().enumerate() {
            if c != 0 {
                let ch = &legality.groups[g].choices[c as usize - 1];
                config.push((legality.groups[g].path.clone(), ch.item.clone()));
                cost += ch.cost;
            }
        }
        if cost > b.budget {
            continue;
        }
        let (mounted, _) = p.graph.mount(&p.model.mounts, &config)?;
        let Some((acc, timing, _tunes, (loss, tail))) = solver::tune::sample_point(p, b, &mounted, &mut next)? else { continue };
        checked += 1;
        // The layout's best tuning is no worse than this sampled (limit-meeting) tuning, and a tuning with the
        // cutoff at the sample's loss still finds a row (independent checks of the tuning search: tiers,
        // limit-restricted hulls, cutoff).
        {
            let mut stats = TuneStats::default();
            let best = best_tuning(p, b, &config, &mounted, cost, &mut stats, None)?;
            tune_checks += 1;
            match &best {
                Some(r) if r.loss < loss || r.loss == loss && r.tail.le_lex(&tail) => {}
                _ => {
                    violations += 1;
                    eprintln!("TUNE VIOLATION {:?}: best {:?} worse than sample ({loss}, {tail:?})", config, best.as_ref().map(|r| (r.loss, r.tail)));
                }
            }
            stats.cutoff = Some(loss);
            let cut = best_tuning(p, b, &config, &mounted, cost, &mut stats, None)?;
            if cut.as_ref().map(|r| (r.loss, r.tail)) != best.as_ref().map(|r| (r.loss, r.tail)) {
                violations += 1;
                eprintln!("CUTOFF VIOLATION {:?}: with cutoff {loss} {:?}, without {:?}", config, cut.as_ref().map(|r| (r.loss, r.tail)), best.as_ref().map(|r| (r.loss, r.tail)));
            }
        }
        if let Some(bd) = b.eval.bound(p, &acc.to_box(&b.weapon, timing, b.relevant_mains)) {
            worst_gap = worst_gap.min(loss - bd.loss);
            loss_sum += loss;
            gap_sum += loss - bd.loss;
            if bd.loss > loss || tail.cmp_lex(&bd.tail) == std::cmp::Ordering::Less {
                violations += 1;
                eprintln!("POINT VIOLATION {:?} bound ({}, {:?}) exact ({loss}, {tail:?})", config, bd.loss, bd.tail);
            }
        } else {
            violations += 1;
            eprintln!("POINT VIOLATION {:?}: bound says infeasible, exact ({loss}, {tail:?})", config);
        }
        // With a dominated choice put in, the build with its replacement is legal, no dearer and no worse.
        for _ in 0..gone.len().min(8) {
            let (g, c, w) = gone[next(gone.len())];
            let mut best = |c: u16| -> Result<Option<(f64, Option<Row>)>, String> {
                let mut at = assign.clone();
                at[g] = c;
                s.set(&at);
                let config: Vec<(String, String)> = at.iter().zip(&legality.groups).filter(|x| *x.0 != 0).map(|(&c, g)| (g.path.clone(), g.choices[c as usize - 1].item.clone())).collect();
                if !s.possible() { return Ok(None); }
                let (mounted, cost) = p.graph.mount(&p.model.mounts, &config)?;
                Ok(Some((cost, best_tuning(p, b, &config, &mounted, cost, &mut TuneStats::default(), None)?)))
            };
            let Some((cost, Some(own))) = best(c)? else { continue };
            swaps += 1;
            let other = best(w)?;
            if !other.as_ref().is_some_and(|(price, r)| *price <= cost && r.as_ref().is_some_and(|r| solver::tune::compare_rows(r, &own).is_lt())) {
                violations += 1;
                eprintln!("DOMINANCE VIOLATION {}: {} for {c} gives {:?}, not better than {:?}: {config:?}", legality.groups[g].path, w, other.and_then(|x| x.1).map(|r| (r.loss, r.tail)), (own.loss, own.tail));
            }
        }
        // Node bounds along a random-length prefix (and the full assignment).
        let mut prefix = vec![solver::legal::UNDECIDED; groups];
        let mut pc = 0.0;
        let cut = next(groups + 1);
        for g in 0..groups {
            if g == cut {
                break;
            }
            prefix[g] = assign[g];
            if assign[g] > 0 {
                pc += legality.groups[g].choices[assign[g] as usize - 1].cost;
            }
        }
        s.set(&prefix);
        let nb = b.node(p, &mut s, pc);
        prefix_checks += 1;
        if !nb.feasible || nb.loss > loss {
            violations += 1;
            eprintln!("NODE VIOLATION depth {cut} {:?}: bound {} exact {loss}", config, nb.loss);
        }
        {
            // The sample, and the layout's best tuning: there the bound is tight, so an error shows.
            let tuned = best_tuning(p, b, &config, &mounted, cost, &mut TuneStats::default(), None)?;
            let rows: Vec<(&solver::fold::Tunes, f64)> = [(&_tunes, loss)].into_iter().chain(tuned.iter().map(|r| (&r.tunes, r.loss))).collect();
            for (tunes, loss) in rows {
            let state = solver::fold::evaluate(p, &mounted, tunes)?;
            let own = b.eval.limits.stats.iter().map(|x| Ok(solver::stats::value(p, &state, &p.model.detailed_stats[x.stat].value)?.num())).collect::<Result<Vec<f64>, String>>()?;
            let priced = priced.get_or_insert_with(|| solver::priced::Priced::new(p, b, legality));
            // Every prefix, up to the whole build, each with no more left to spend than the build does.
            let spare = b.budget - cost;
            let (mut at, mut cost) = (vec![solver::legal::UNDECIDED; groups], 0.0);
            for cut in 0..=groups {
                if cut > 0 {
                    at[cut - 1] = assign[cut - 1];
                    if assign[cut - 1] > 0 { cost += legality.groups[cut - 1].choices[assign[cut - 1] as usize - 1].cost; }
                }
                s.set(&at);
                let mut ban = vec![0; groups];
                match priced.refutes(p, b, &mut s, cost + spare, Some(loss), Some(&own), &mut ban, solver::priced::TUNING) {
                    Some(true) => {
                        violations += 1;
                        eprintln!("PRICED VIOLATION depth {cut} refuted, exact {loss} own {own:?} {:?}", config);
                    }
                    None => na += 1,
                    // Nor may a choice of the build itself be ruled out.
                    Some(false) => for g in (0..groups).filter(|&g| at[g] == solver::legal::UNDECIDED && solver::priced::banned(&ban, g, assign[g] as usize)) {
                        violations += 1;
                        eprintln!("BAN VIOLATION depth {cut} {}={} {:?}", legality.groups[g].path, assign[g], config);
                    },
                }
            }
            // Cut into parts of its sliders' ranges, one part must keep the build's own positions.
            if priced.split(p, b, &mut s, cost + spare, Some(loss), Some(&own), &vec![0; groups], 100, &|| false, &mut |_| false) == Some(true) {
                violations += 1;
                eprintln!("SPLIT VIOLATION exact {loss} own {own:?} {:?}", config);
            }
            }
            s.set(&prefix);
        }
        // A pinned prefix: the layout's best loss must equal the decided purchases' best loss, its best row must
        // use a listed loss-optimal tuning, and its handling must not be below the tie-set handling bound.
        if nb.feasible && nb.core.is_some() {
            pinned_checks += 1;
            let prefix_config: Vec<(String, String)> = prefix
                .iter()
                .enumerate()
                .filter(|&(_, &c)| c != 0 && c != solver::legal::UNDECIDED)
                .map(|(g, &c)| (legality.groups[g].path.clone(), legality.groups[g].choices[c as usize - 1].item.clone()))
                .collect();
            let mut stats = TuneStats::default();
            let (pm, pcost) = p.graph.mount(&p.model.mounts, &prefix_config)?;
            let (fm, fcost) = p.graph.mount(&p.model.mounts, &config)?;
            let full = best_tuning(p, b, &config, &fm, fcost, &mut stats, None)?;
            match (best_tuning(p, b, &prefix_config, &pm, pcost, &mut stats, None)?, full) {
                // A plateau pin claims less (`search.rs`): with the representative on the plateau, a completion's loss is
                // the pin's or at least the off-plateau bound; with it off the plateau, the pin is not used.
                (Some(pr), Some(fr)) if nb.plateau.is_some() => {
                    let (plat, off) = nb.plateau.as_ref().unwrap();
                    if b.on_plateau(&pm, plat) && fr.loss != pr.loss && fr.loss < *off {
                        violations += 1;
                        eprintln!("PLATEAU VIOLATION depth {cut} {:?}: pinned {} off-plateau bound {off} exact {}", config, pr.loss, fr.loss);
                    }
                }
                (Some(pr), Some(fr)) => {
                    if pr.loss != fr.loss {
                        violations += 1;
                        eprintln!("PIN VIOLATION depth {cut} {:?}: pinned {} exact {}", config, pr.loss, fr.loss);
                    } else if let Some(ties) = loss_ties(p, b, &pm, pr.loss, 64)?.filter(|t| !t.is_empty()) {
                        let restricted = best_tuning(p, b, &config, &fm, fcost, &mut stats, Some(&ties))?;
                        if restricted.as_ref().map(|r| (r.loss, r.tail, &r.tunes_key)) != Some((fr.loss, fr.tail, &fr.tunes_key)) {
                            violations += 1;
                            eprintln!("TIE VIOLATION depth {cut} {:?}: tie-restricted tuning differs", config);
                        }
                        let mut h = solver::objective::Tail::infinite(solver::objective::MAX_TERMS as u8);
                        for tie in &ties {
                            let mut per: HashMap<usize, Vec<(usize, usize)>> = HashMap::new();
                            for &(n, c, k) in tie {
                                per.entry(n).or_default().push((c, k));
                            }
                            let ov: HashMap<usize, Contrib> = per.into_iter().map(|(n, f)| (n, b.with_controls(n, &f))).collect();
                            let tb = b.node_with(p, &mut s, pc, &ov, None, None);
                            if tb.feasible {
                                h = h.min_lex(tb.tail);
                            }
                        }
                        if fr.tail.cmp_lex(&h) == std::cmp::Ordering::Less {
                            violations += 1;
                            eprintln!("TIE VIOLATION depth {cut} {:?}: tail bound {h:?} exact {:?}", config, fr.tail);
                        }
                    }
                }
                (None, Some(_)) if nb.plateau.is_none() => {
                    violations += 1;
                    eprintln!("PIN VIOLATION depth {cut} {:?}: decided purchases unscorable, layout scorable", config);
                }
                _ => {}
            }
        }
    }
    println!("{}", serde_json::json!({"samples": checked, "priced_na": na, "prefix_checks": prefix_checks, "pinned_checks": pinned_checks, "tune_checks": tune_checks, "swaps": swaps, "violations": violations, "min_gap": worst_gap, "mean_loss": loss_sum / checked as f64, "mean_gap": gap_sum / checked as f64, "weapon": p.model.weapon_id}));
    Ok(if violations == 0 { 0 } else { 1 })
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("solve") {
        let code = solve(&args[1..])?;
        std::process::exit(code);
    }
    if args.first().map(String::as_str) != Some("score") {
        return Err("usage: solver score [--model <file>] < requests.ndjson | solver solve --model <file> [--request <json>] [--seconds 0]".into());
    }
    let stdin = io::stdin();
    let mut lines = stdin.lock().lines();
    let text = match args.iter().position(|a| a == "--model") {
        Some(i) => std::fs::read_to_string(args.get(i + 1).ok_or("--model needs a file")?).map_err(|e| e.to_string())?,
        None => lines.next().ok_or("no model on stdin")?.map_err(|e| e.to_string())?,
    };
    let started = std::time::Instant::now();
    let model = Model::parse(&text)?;
    let stamp = model.stamp.clone();
    let prepared = Prepared::new(model)?;
    eprintln!("model {} loaded in {:.1} ms", stamp.data_hash, started.elapsed().as_secs_f64() * 1e3);
    let stdout = io::stdout();
    let mut out = BufWriter::new(stdout.lock());
    for line in lines {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Request>(&line) {
            Err(e) => json!({"id": null, "ok": false, "error": format!("bad request: {e}")}),
            Ok(request) => {
                let config: Vec<(String, String)> = request.config.into_iter().map(|r| (r.slot_path, r.item_id)).collect();
                match prepared.score(&config, &request.tunes, &request.weights).and_then(|s| {
                    // Every registered detailed stat (null when the pack lacks its data) and the floored main stats.
                    let state = solver::fold::evaluate(&prepared, &s.mounted, &request.tunes)?;
                    let mut limits = serde_json::Map::new();
                    for d in &prepared.model.detailed_stats {
                        let v = if d.available { solver::stats::value(&prepared, &state, &d.value)?.json() } else { None };
                        limits.insert(d.id.clone(), json!(v));
                    }
                    let mut mains = serde_json::Map::new();
                    for (key, main) in solver::stats::FLOOR_STATS {
                        let name = format!("WeaponMainAttribute.MainAttrValues.{main}");
                        let Some(t) = prepared.model.targets.iter().position(|t| *t == name) else { continue };
                        let base = prepared.model.main_attr_bases.get(main).copied().flatten().unwrap_or(f64::NAN);
                        mains.insert(key.into(), json!(state.numeric.value(t as u32, base)));
                    }
                    Ok((s, limits, mains))
                }) {
                    Ok((s, limits, mains)) => {
                        let nodes = &prepared.model.mounts.nodes;
                        json!({"id": request.id, "ok": true, "loss": s.loss, "handling": s.handling, "cost": s.cost,
                            "components": {"pattern": s.components.pattern, "string_ms": s.components.string_ms, "camera": s.components.camera,
                                "shake2": s.components.shake2, "kick": s.components.kick, "ads_seconds": s.components.ads_seconds,
                                "sprint_to_fire_seconds": s.components.sprint_to_fire_seconds},
                            "limits": limits, "stats": mains,
                            "mounted": s.mounted.iter().map(|m| [&nodes[m.node].path, &nodes[m.node].item]).collect::<Vec<_>>()})
                    }
                    Err(e) => json!({"id": request.id, "ok": false, "error": e}),
                }
            }
        };
        serde_json::to_writer(&mut out, &reply).map_err(|e| e.to_string())?;
        out.write_all(b"\n").map_err(|e| e.to_string())?;
    }
    out.flush().map_err(|e| e.to_string())
}

fn main() {
    if let Err(e) = run() {
        eprintln!("solver: {e}");
        std::process::exit(1);
    }
}
