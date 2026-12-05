//! `accelerated score [--model <file>]`: NDJSON scoring service.
//! stdin: the model JSON on the first line (unless --model is given), then one request per line:
//!   {"id": any, "config": [{"slotPath": "...", "itemId": "..."}], "tunes": {path: {tuneId: value}},
//!    "weights": [["pattern", 0.5], ["camera", 0], ["kick", 0.5]]}
//! stdout: one result per request: {"id", "ok": true, "loss", "handling", "cost", "components", "mounted"}
//! or {"id", "ok": false, "error"}. Logs go to stderr. Exit 1 on a model error.
use accelerated::bound::{Bounder, Contrib};
use accelerated::tune::{best_tuning, loss_ties, TuneStats};
use accelerated::boxeval::{Evaluator, Limits};
use accelerated::fold::Tunes;
use accelerated::legal::Legality;
use accelerated::search::{Options, Search};
use accelerated::model::Model;
use accelerated::scorer::Prepared;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{self, BufRead, BufWriter, Write};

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

#[derive(Deserialize)]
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
        let gun_stability = accelerated::stats::reads_gun_stability(&s.value);
        if gun_stability {
            if let Err(e) = &p.kick {
                return Err(format!("cannot apply {id}: {e}"));
            }
        }
        limits.stats.push(accelerated::stats::StatLimit { id: id.clone(), stat, limit: value, minimum: s.direction == "min", gun_stability });
    }
    for (key, minimum) in &request.minimum_stats {
        let Some(&(_, main)) = accelerated::stats::FLOOR_STATS.iter().find(|(k, _)| k == key) else {
            return Err("minimum_stats accepts nonnegative control, handling, stability and accuracy only".into());
        };
        if !minimum.is_finite() || *minimum < 0.0 {
            return Err("minimum_stats accepts nonnegative control, handling, stability and accuracy only".into());
        }
        let name = format!("WeaponMainAttribute.MainAttrValues.{main}");
        let target = m.targets.iter().position(|t| *t == name).ok_or_else(|| format!("model lacks {name}"))? as u32;
        let base = m.main_attr_bases.get(main).copied().flatten().unwrap_or(f64::NAN);
        limits.floors.push(accelerated::stats::Floor { key: key.clone(), main: target, base, minimum: *minimum });
    }
    if let Some(cap) = request.pattern_max {
        if !cap.is_finite() {
            return Err("pattern cap must be finite".into());
        }
        limits.pattern_max = Some(cap);
    }
    Ok((limits, ignored))
}

/// The constrained values of a build: each limited stat (`detailedValues`) and each floored main stat.
fn constrained_values(p: &Prepared, limits: &Limits, config: &[(String, String)], tunes: &Tunes) -> Result<(Value, Value), String> {
    let (mounted, _) = p.graph.mount(&p.model.mounts, config)?;
    let state = accelerated::fold::evaluate(p, &mounted, tunes)?;
    let compute = || match &p.kick {
        Ok(Some(profile)) => accelerated::rms::gun_stability(p, profile, &state),
        Ok(None) => Ok(None),
        Err(e) => Err(e.clone()),
    };
    let gun = accelerated::stats::Gun::new(&compute);
    let mut detailed = serde_json::Map::new();
    for s in &limits.stats {
        let v = accelerated::stats::value(p, &state, &p.model.detailed_stats[s.stat].value, &gun)?;
        detailed.insert(s.id.clone(), json!(v.json()));
    }
    let mut stats = serde_json::Map::new();
    for f in &limits.floors {
        stats.insert(f.key.clone(), json!(Limits::floor_value(&state, f)));
    }
    Ok((Value::Object(detailed), Value::Object(stats)))
}

fn row_json(p: &Prepared, row: &accelerated::tune::Row) -> Value {
    let _ = p;
    json!({"loss": row.loss, "handling": row.handling, "cost": row.cost, "score": row.score(),
        "config": row.config.iter().map(|(s, i)| json!({"slotPath": s, "itemId": i})).collect::<Vec<_>>(),
        "tunes": row.tunes})
}

/// `accelerated solve --model <file> --request '<json>' [--seconds 0] [--dive <depth>] [--progress]`
fn solve(args: &[String]) -> Result<i32, String> {
    let file = flag(args, "--model").ok_or("solve needs --model <file>")?;
    let text = std::fs::read_to_string(file).map_err(|e| e.to_string())?;
    let request: SolveRequest = serde_json::from_str(flag(args, "--request").unwrap_or("{\"weights\":{\"pattern\":0.5,\"camera\":0,\"kick\":0.5}}"))
        .map_err(|e| format!("bad --request: {e}"))?;
    let seconds: f64 = flag(args, "--seconds").unwrap_or("0").parse().map_err(|_| "bad --seconds")?;
    let started = std::time::Instant::now();
    let model = Model::parse(&text)?;
    let stamp = model.stamp.clone();
    let prepared = Prepared::new(model)?;
    // Weight order as the request gives them (JSON object order is not kept: use the preset's key order).
    let weights: Vec<(String, f64)> = ["pattern", "camera", "kick"]
        .iter()
        .map(|k| (k.to_string(), request.weights.get(*k).copied().unwrap_or(0.0)))
        .collect();
    let (limits, ignored_limits) = parse_limits(&prepared, &request)?;
    let mut legality = Legality::new(&prepared.model.mounts)?;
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
    let eval = Evaluator::new(&prepared, &weights, (-400, 400), gather("adsRecoilProfileId"), &gather("aimingProfileId"), limits.clone(), &reachable)?;
    // Warfare has no prices (every cost 0, no budget): the budget is 0 and only Max is searched.
    let priceless = m.mode == "mp";
    let budget = if priceless { 0.0 } else { m.mounts.budget.ok_or("Detonation or Operations budget required")? };
    let mut bounder = Bounder::new(&prepared, &legality, eval, budget)?;
    let mut block_spans: Vec<(usize, usize)> = Vec::new();
    // Decision order: the slots whose open table loosens the root bound most go first; a slot follows the
    // slot of its host. (Any order is exact; this one makes bounds tight early.)
    {
        let n = legality.groups.len();
        // Blocks (ticket 03, ruled 2026-12-05): a block host's subtree follows it contiguously. Default: the barrel,
        // i.e. the weapon's root slot with socket id 2 (CI-19 80.8k -> 40.4k nodes, MP5 +4%, others unchanged).
        // `--blocks none` turns it off; `--blocks <path,...>` sets the hosts.
        let blocks: Vec<String> = match flag(args, "--blocks") {
            Some("none") => Vec::new(),
            Some(v) => v.split(',').map(String::from).collect(),
            None => prepared.model.mounts.groups.iter().filter(|g| g.path.is_empty()).flat_map(|g| g.slots.iter()).filter(|s| s.socket_id == 2).map(|s| s.path.clone()).collect(),
        };
        let influence: Vec<f64> = (0..n).map(|g| bounder.slot_influence(&prepared, g)).collect();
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
        let mut placed = vec![false; n];
        let mut order = Vec::with_capacity(n);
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
        while order.len() < n {
            let next = (0..n)
                .filter(|&g| !placed[g] && parents[g].is_none_or(|q| placed[q]))
                .max_by(|&a, &b| influence[a].total_cmp(&influence[b]).then(b.cmp(&a)))
                .unwrap();
            placed[next] = true;
            order.push(next);
            if blocks.contains(&legality.groups[next].path) {
                // A block (ticket 03): the host's whole subtree follows it contiguously, in the same order rule.
                let start = order.len() - 1;
                while let Some(g) = (0..n)
                    .filter(|&g| !placed[g] && under(g, next) && parents[g].is_none_or(|q| placed[q]))
                    .max_by(|&a, &b| influence[a].total_cmp(&influence[b]).then(b.cmp(&a)))
                {
                    placed[g] = true;
                    order.push(g);
                }
                block_spans.push((start, order.len()));
            }
        }
        drop(index);
        let report: Vec<String> = order.iter().map(|&g| format!("{}:{:.2}", legality.groups[g].path, influence[g])).collect();
        eprintln!("decision order {}", report.join(" "));
        legality.reorder(&order);
        let eval = Evaluator::new(&prepared, &weights, (-400, 400), gather("adsRecoilProfileId"), &gather("aimingProfileId"), limits.clone(), &reachable)?;
        bounder = Bounder::new(&prepared, &legality, eval, budget)?;
    }
    let prep_ms = started.elapsed().as_secs_f64() * 1e3;
    eprintln!("prepared in {prep_ms:.0} ms: {} decision groups, {} table cells, {} levels", legality.groups.len(), bounder.table_cells(), bounder.levels.count);
    if args.iter().any(|a| a == "--diag") {
        let (split, full) = bounder.root_diagnostics(&prepared);
        eprintln!("root loss bound: budget split within the root table {split}, slot tables at full budget {full}");
    }
    bounder.per_slot_only = args.iter().any(|a| a == "--per-slot-bound");
    if args.iter().any(|a| a == "--exp-args") {
        // Every reachable Gun Stability exp argument with the Rust result, as JSON (tests/accelerated_exp.mjs).
        let xs = bounder.exp_arguments(&prepared)?;
        let rows: Vec<(f64, String)> = xs.iter().map(|&x| (x, format!("{:016x}", accelerated::exp::exp(x).to_bits()))).collect();
        println!("{}", json!({"weapon": prepared.model.weapon_id, "arguments": rows}));
        return Ok(0);
    }
    if let Some(n) = flag(args, "--check-bound") {
        let samples: usize = n.parse().map_err(|_| "--check-bound needs a count")?;
        return check_bound(&prepared, &legality, &bounder, samples);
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
        eprintln!("leaf bound loss {} handling {}", nb.loss, nb.handling);
        bounder.debug_box(&prepared, &mut s);
        {
            let config: Vec<(String, String)> = rows.iter().map(|r| (r.slot_path.clone(), r.item_id.clone())).collect();
            let (mounted, cost) = prepared.graph.mount(&prepared.model.mounts, &config)?;
            let mut st = accelerated::tune::TuneStats::default();
            let t0 = std::time::Instant::now();
            let row = accelerated::tune::best_tuning(&prepared, &bounder, &config, &mounted, cost, &mut st, None)?;
            eprintln!("best tuning {:?} leaves {} bounds {} in {:?}", row.map(|r| (r.loss, r.handling, r.tunes_key)), st.leaves, st.bounds, t0.elapsed());
        }
        let mut prefix = vec![accelerated::legal::UNDECIDED; legality.groups.len()];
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
            for (writes, modifier, values) in accelerated::bound::control_functions(&prepared, control) {
                if modifier == accelerated::model::Modifier::Add && values.iter().any(|v| v.is_finite() && (v.fract() != 0.0 || v.abs() > (1u64 << 20) as f64)) {
                    inexact_tuned.extend(writes);
                }
            }
        }
    }
    let symmetry = if args.iter().any(|a| a == "--no-symmetry") {
        accelerated::symmetry::Symmetry::none(legality.groups.len())
    } else {
        accelerated::symmetry::Symmetry::new(&prepared.model, &legality, &|w| inexact_tuned.contains(&w))
    };
    let packages = if args.iter().any(|a| a == "--no-packages") {
        None
    } else {
        let directions = accelerated::packages::request_directions(&prepared.model, &limits);
        accelerated::packages::Packages::new(&prepared.model, &legality, &|w| inexact_tuned.contains(&w), &directions,
            !args.iter().any(|a| a == "--no-dominance"))
    };
    let package_json = packages.as_ref().map(|k| json!({"layer1": k.layer1, "layer3": k.layer3}));
    eprintln!("patch packages {package_json:?}");
    let classes: Vec<Vec<&str>> = symmetry.classes().iter().map(|c| c.iter().map(|&g| legality.groups[g].path.as_str()).collect()).collect();
    eprintln!("symmetry classes {classes:?}, {} equivalent-item choices dropped", symmetry.redundant_count());
    let redundant_count = symmetry.redundant_count();
    let classes_json = json!(classes);
    // Spec §7: one worker per logical CPU unless --threads says otherwise, with Windows HighQoS.
    let threads = match flag(args, "--threads") {
        Some(t) => t.parse::<usize>().map_err(|_| "--threads needs a positive count")?.max(1),
        None => std::thread::available_parallelism().map_or(1, |n| n.get()),
    };
    high_qos();
    let opts = Options { threads, seconds, dive_depth: dive, progress: args.iter().any(|a| a == "--progress"), block_end, symmetry, packages, max_only: priceless };
    let out = Search::new(&prepared, &bounder, &legality, opts).run()?;
    let label = |proven: bool| if proven { "certified" } else { "best_found" };
    let mut results = Vec::new();
    for (name, row, proven) in [("Max", &out.max, out.proven[0]), ("Min", &out.min, out.proven[1]), ("Balanced", &out.balanced, out.proven[2])] {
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
    let phases: Vec<Value> = ["maximum", "minimum", "balanced"].iter().zip(&out.stats).zip(out.proven)
        .map(|((name, s), proven)| json!({"phase": name, "ms": s.ms, "nodes": s.nodes, "layouts": s.layouts, "parked": s.parked, "proven": proven}))
        .collect();
    let all = out.proven.iter().all(|&x| x);
    let result = json!({"solver": "accelerated", "stamp": {"schema": stamp.schema, "runtime_hash": stamp.runtime_hash,
        "data_version": stamp.data_version, "data_hash": stamp.data_hash},
        "weapon_id": prepared.model.weapon_id, "mode": prepared.model.mode, "weights": request.weights,
        "stat_limits": request.stat_limits, "ignored_stat_limits": ignored_limits,
        "minimum_stats": request.minimum_stats.iter().map(|(k, v)| (k.clone(), json!(v))).collect::<serde_json::Map<_, _>>(),
        "pattern_max": request.pattern_max,
        "proven": {"maximum": out.proven[0], "minimum": out.proven[1], "balanced": out.proven[2]},
        "search_complete": all, "max_lower_bound": out.max_lower, "results": results, "phases": phases,
        "stats": {"threads": threads, "nodes": out.total_nodes, "symmetry_cuts": out.symmetry_cuts, "patch_packages": package_json,
            "package_cuts": out.package_cuts, "package_leaf_cuts": out.package_leaf_cuts, "symmetry_classes": classes_json, "equivalent_item_choices": redundant_count, "frontier_peak": out.frontier_peak, "tune_leaves": out.tune_leaves,
            "tune_bounds": out.tune_bounds, "pinned_tunings": out.pinned_tunings, "elapsed_ms": out.elapsed_ms, "prepare_ms": prep_ms,
            "table_cells": bounder.table_cells(), "budget_levels": bounder.levels.count, "decision_groups": legality.groups.len()}});
    println!("{}", serde_json::to_string(&result).map_err(|e| e.to_string())?);
    Ok(if all { 0 } else { 2 })
}

/// Soundness sampling (spec §9): random legal layouts and random tunings. At each, the point bound and the node
/// bound of every prefix of the layout's decisions must not exceed the exact score.
fn check_bound(p: &Prepared, legality: &Legality, b: &Bounder, samples: usize) -> Result<i32, String> {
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
    let mut attempts = 0usize;
    while checked < samples && attempts < samples * 50 {
        attempts += 1;
        // A random legal layout: each group in order takes a random choice that keeps the assignment possible.
        let mut s = legality.session();
        let mut assign = vec![accelerated::legal::UNDECIDED; groups];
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
        let Some((acc, timing, _tunes, (loss, handling))) = accelerated::tune::sample_point(p, b, &mounted, &mut next)? else { continue };
        checked += 1;
        // The layout's best tuning is no worse than this sampled (limit-meeting) tuning, and a tuning with the
        // cutoff at the sample's loss still finds a row (independent checks of the tuning search: tiers,
        // limit-restricted hulls, cutoff).
        {
            let mut stats = TuneStats::default();
            let best = best_tuning(p, b, &config, &mounted, cost, &mut stats, None)?;
            tune_checks += 1;
            match &best {
                Some(r) if r.loss < loss || r.loss == loss && r.handling <= handling => {}
                _ => {
                    violations += 1;
                    eprintln!("TUNE VIOLATION {:?}: best {:?} worse than sample ({loss}, {handling})", config, best.as_ref().map(|r| (r.loss, r.handling)));
                }
            }
            stats.cutoff = Some(loss);
            let cut = best_tuning(p, b, &config, &mounted, cost, &mut stats, None)?;
            if cut.as_ref().map(|r| (r.loss, r.handling)) != best.as_ref().map(|r| (r.loss, r.handling)) {
                violations += 1;
                eprintln!("CUTOFF VIOLATION {:?}: with cutoff {loss} {:?}, without {:?}", config, cut.as_ref().map(|r| (r.loss, r.handling)), best.as_ref().map(|r| (r.loss, r.handling)));
            }
        }
        if let Some(bd) = b.eval.bound(p, &acc.to_box(&b.weapon, timing, b.relevant_mains)) {
            worst_gap = worst_gap.min(loss - bd.loss);
            loss_sum += loss;
            gap_sum += loss - bd.loss;
            if bd.loss > loss || bd.handling > handling {
                violations += 1;
                eprintln!("POINT VIOLATION {:?} bound ({}, {}) exact ({loss}, {handling})", config, bd.loss, bd.handling);
            }
        } else {
            violations += 1;
            eprintln!("POINT VIOLATION {:?}: bound says infeasible, exact ({loss}, {handling})", config);
        }
        // Node bounds along a random-length prefix (and the full assignment).
        let mut prefix = vec![accelerated::legal::UNDECIDED; groups];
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
        // A pinned prefix: the layout's best loss must equal the decided purchases' best loss, its best row must
        // use a listed loss-optimal tuning, and its handling must not be below the tie-set handling bound.
        if nb.feasible && nb.core.is_some() {
            pinned_checks += 1;
            let prefix_config: Vec<(String, String)> = prefix
                .iter()
                .enumerate()
                .filter(|&(_, &c)| c != 0 && c != accelerated::legal::UNDECIDED)
                .map(|(g, &c)| (legality.groups[g].path.clone(), legality.groups[g].choices[c as usize - 1].item.clone()))
                .collect();
            let mut stats = TuneStats::default();
            let (pm, pcost) = p.graph.mount(&p.model.mounts, &prefix_config)?;
            let (fm, fcost) = p.graph.mount(&p.model.mounts, &config)?;
            let full = best_tuning(p, b, &config, &fm, fcost, &mut stats, None)?;
            match (best_tuning(p, b, &prefix_config, &pm, pcost, &mut stats, None)?, full) {
                (Some(pr), Some(fr)) => {
                    if pr.loss != fr.loss {
                        violations += 1;
                        eprintln!("PIN VIOLATION depth {cut} {:?}: pinned {} exact {}", config, pr.loss, fr.loss);
                    } else if let Some(ties) = loss_ties(p, b, &pm, pr.loss, 64)?.filter(|t| !t.is_empty()) {
                        let restricted = best_tuning(p, b, &config, &fm, fcost, &mut stats, Some(&ties))?;
                        if restricted.as_ref().map(|r| (r.loss, r.handling, &r.tunes_key)) != Some((fr.loss, fr.handling, &fr.tunes_key)) {
                            violations += 1;
                            eprintln!("TIE VIOLATION depth {cut} {:?}: tie-restricted tuning differs", config);
                        }
                        let mut h = f64::INFINITY;
                        for tie in &ties {
                            let mut per: HashMap<usize, Vec<(usize, usize)>> = HashMap::new();
                            for &(n, c, k) in tie {
                                per.entry(n).or_default().push((c, k));
                            }
                            let ov: HashMap<usize, Contrib> = per.into_iter().map(|(n, f)| (n, b.with_controls(n, &f))).collect();
                            let tb = b.node_with(p, &mut s, pc, &ov);
                            if tb.feasible {
                                h = h.min(tb.handling);
                            }
                        }
                        if h > fr.handling {
                            violations += 1;
                            eprintln!("TIE VIOLATION depth {cut} {:?}: handling bound {h} exact {}", config, fr.handling);
                        }
                    }
                }
                (None, Some(_)) => {
                    violations += 1;
                    eprintln!("PIN VIOLATION depth {cut} {:?}: decided purchases unscorable, layout scorable", config);
                }
                _ => {}
            }
        }
    }
    println!("{}", serde_json::json!({"samples": checked, "prefix_checks": prefix_checks, "pinned_checks": pinned_checks, "tune_checks": tune_checks, "violations": violations, "min_gap": worst_gap, "mean_loss": loss_sum / checked as f64, "mean_gap": gap_sum / checked as f64, "weapon": p.model.weapon_id}));
    Ok(if violations == 0 { 0 } else { 1 })
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("solve") {
        let code = solve(&args[1..])?;
        std::process::exit(code);
    }
    if args.first().map(String::as_str) != Some("score") {
        return Err("usage: accelerated score [--model <file>] < requests.ndjson | accelerated solve --model <file> [--request <json>] [--seconds 0]".into());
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
                    let state = accelerated::fold::evaluate(&prepared, &s.mounted, &request.tunes)?;
                    let compute = || match &prepared.kick {
                        Ok(Some(profile)) => accelerated::rms::gun_stability(&prepared, profile, &state),
                        Ok(None) => Ok(None),
                        Err(e) => Err(e.clone()),
                    };
                    let gun = accelerated::stats::Gun::new(&compute);
                    let mut limits = serde_json::Map::new();
                    for d in &prepared.model.detailed_stats {
                        let v = if d.available { accelerated::stats::value(&prepared, &state, &d.value, &gun)?.json() } else { None };
                        limits.insert(d.id.clone(), json!(v));
                    }
                    let mut mains = serde_json::Map::new();
                    for (key, main) in accelerated::stats::FLOOR_STATS {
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
                            "components": {"pattern": s.components.pattern, "camera": s.components.camera,
                                "kick": s.components.kick, "ads_seconds": s.components.ads_seconds,
                                "sprint_to_fire_seconds": s.components.sprint_to_fire_seconds,
                                "horizontal_speed": s.components.horizontal_speed},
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
        eprintln!("accelerated: {e}");
        std::process::exit(1);
    }
}
