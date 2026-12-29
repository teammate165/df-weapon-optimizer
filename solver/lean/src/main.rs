//! `lean score [--model <file>]`: NDJSON scoring service.
//! stdin: the model JSON on the first line (unless --model is given), then one request per line:
//!   {"id": any, "config": [{"slotPath": "...", "itemId": "..."}], "tunes": {path: {tuneId: value}},
//!    "weights": [["pattern", 0.5], ["camera", 0], ["kick", 0.5]]}
//! stdout: one result per request: {"id", "ok": true, "loss", "handling", "cost", "components", "mounted"}
//! or {"id", "ok": false, "error"}. Logs go to stderr. Exit 1 on a model error.
use lean as solver;
use serde::Deserialize;
use serde_json::{json, Value};
use solver::fold::Tunes;
use solver::model::Model;
use solver::request::Question;
use solver::scorer::Prepared;
use solver::search::Clock;
use solver::solve::Options;
use std::io::{self, BufRead, BufWriter, Write};

#[global_allocator]
static LISTS: solver::alloc::Lists = solver::alloc::Lists;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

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

fn score(args: &[String]) -> Result<(), String> {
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

fn flag<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).map(String::as_str)
}

/// Set by a stop command on stdin, or by Ctrl+C: the search ends with its best builds as Best found.
static STOP: OnceLock<Arc<AtomicBool>> = OnceLock::new();

/// The first Ctrl+C or Ctrl+Break asks the search to stop; the second ends the process.
#[cfg(windows)]
fn stop_on_ctrl_c() {
    unsafe extern "system" fn handler(kind: u32) -> i32 {
        let first = kind <= 1 && STOP.get().is_some_and(|stop| !stop.swap(true, Relaxed));
        if first {
            eprintln!("solver: stop requested (Ctrl+C); finishing with Best found results");
        }
        i32::from(first)
    }
    unsafe extern "system" {
        fn SetConsoleCtrlHandler(handler: Option<unsafe extern "system" fn(u32) -> i32>, add: i32) -> i32;
    }
    // SAFETY: registers a handler with the documented signature; it only touches an atomic.
    unsafe {
        SetConsoleCtrlHandler(Some(handler), 1);
    }
}

#[cfg(not(windows))]
fn stop_on_ctrl_c() {}

/// Later stdin lines: `{"cmd":"stop"}`. WebAssembly has no threads: there the host ends the worker and keeps the last hook line.
fn read_commands(stop: Arc<AtomicBool>) {
    if cfg!(target_os = "wasi") {
        return;
    }
    std::thread::spawn(move || for line in io::stdin().lines().map_while(Result::ok).filter(|l| !l.trim().is_empty()) {
        match serde_json::from_str::<Value>(&line).ok().as_ref().and_then(|v| v["cmd"].as_str()) {
            Some("stop" | "pause") => stop.store(true, Relaxed),
            _ => eprintln!("lean: ignored stdin line (expected {{\"cmd\":\"stop\"}})"),
        }
    });
}

/// `lean solve (--model <file> --request <json> | --stdin) [--seconds 0] [--progress [--progress-seconds 2]] [--hook-ms N]
/// [--stop-after <max|min|bal>:<nodes>|quick:<steps>] [--no-symmetry] [--no-packages] [--no-dominance] [--check-bound N [--raise <rule>:<factor>]]`
///
/// `--stdin`: the model is the first line and the request the second. The result is the last line of stdout. Exit 0: certified, 2: Best
/// found, 1: error. `--threads`: at most this many (default: every logical CPU; WebAssembly has one).
fn solve(args: &[String]) -> Result<i32, String> {
    let has = |name: &str| args.iter().any(|a| a == name);
    let number = |name: &str, default: f64| flag(args, name).map_or(Ok(default), |v| v.parse::<f64>().map_err(|_| format!("{name} needs a number")));
    known(args)?;
    let (model, request) = if has("--stdin") {
        let line = |what: &str| {
            let mut s = String::new();
            match io::stdin().read_line(&mut s) {
                Ok(0) => Err(format!("--stdin: no {what} line")),
                Ok(_) => Ok(s),
                Err(e) => Err(e.to_string()),
            }
        };
        (line("model")?, line("request")?)
    } else {
        let file = flag(args, "--model").ok_or("solve needs --model <file> or --stdin")?;
        (std::fs::read_to_string(file).map_err(|e| e.to_string())?, flag(args, "--request").ok_or("solve needs --request <json>")?.to_string())
    };
    let (seconds, started) = (number("--seconds", 0.0)?, Instant::now());
    let q = Question::new(&model, &request)?;
    if let Some(n) = flag(args, "--check-bound") {
        return check_bound(&q, args, n.parse().map_err(|_| "--check-bound needs a count")?);
    }
    let stop = STOP.get_or_init(Default::default).clone();
    read_commands(stop.clone());
    stop_on_ctrl_c();
    let clock = Clock { started, deadline: (seconds > 0.0).then(|| started + Duration::from_secs_f64(seconds)), stop };
    let stop_after = flag(args, "--stop-after").map(|v| -> Option<(usize, u64)> {
        let (goal, n) = v.split_once(':')?;
        Some((["max", "min", "bal", "quick"].iter().position(|g| *g == goal)?, n.parse().ok()?))
    }).map(|x| x.ok_or("--stop-after needs <max|min|bal|quick>:<count>")).transpose()?;
    let threads = match flag(args, "--threads") {
        _ if cfg!(target_os = "wasi") => 1,
        Some(v) => v.parse::<usize>().map_err(|_| "--threads needs a positive count")?.max(1),
        None => std::thread::available_parallelism().map_or(1, |n| n.get()),
    };
    let options = Options { threads, stop_after, progress: if has("--progress") { number("--progress-seconds", 2.0)? } else { 0.0 }, hook: number("--hook-ms", 0.0)? / 1e3,
        symmetry: !has("--no-symmetry"), packages: !has("--no-packages"), dominance: !has("--no-dominance") };
    let done = solver::solve::solve(&q, clock, &options)?;
    solver::profile::print();
    Ok(if done { 0 } else { 2 })
}

/// Every option and test switch must be known: an ignored one makes a test or a measurement pass without what it asked for.
fn known(args: &[String]) -> Result<(), String> {
    const VALUED: [&str; 9] = ["--model", "--request", "--seconds", "--progress-seconds", "--hook-ms", "--stop-after", "--threads", "--check-bound", "--raise"];
    const PLAIN: [&str; 5] = ["--stdin", "--progress", "--no-symmetry", "--no-packages", "--no-dominance"];
    const SWITCHES: [&str; 3] = ["ACCEL_PROFILE", "ACCEL_TEST_NODE_DELAY_US", "ACCEL_SCRATCH"];
    let mut rest = args.iter();
    while let Some(a) = rest.next() {
        match a.as_str() {
            "--checkpoint" | "--resume" => return Err(format!("{a}: this solver keeps no checkpoints")),
            a if VALUED.contains(&a) => { rest.next().ok_or_else(|| format!("{a} needs a value"))?; }
            a if PLAIN.contains(&a) => {}
            _ => return Err(format!("unknown option {a}")),
        }
    }
    let wrong = std::env::vars_os().filter_map(|x| x.0.into_string().ok()).find(|x| x.starts_with("ACCEL_") && !SWITCHES.contains(&x.as_str()));
    wrong.map_or(Ok(()), |x| Err(format!("{x}: this solver has no such switch")))
}

/// `solver::check`, over every build: no choice is dropped.
fn check_bound(q: &Question, args: &[String], samples: usize) -> Result<i32, String> {
    let solver::solve::Prepared { legality, mut b, .. } = solver::solve::prepare(q, &q.limits, false, false)?;
    let mut dirs = q.directions(&b.eval);
    // --raise <rule>:<factor> makes one rule unsound, to show that the sampling notices.
    match flag(args, "--raise").map(|v| v.split_once(':').and_then(|(rule, f)| Some((rule, f.parse::<f64>().ok()?))).ok_or("--raise needs <rule>:<factor>")).transpose()? {
        None => {}
        Some(("joint", f)) => b.eval.joint.as_mut().ok_or("--raise joint: the joint kick bound is off here")?.raise(f),
        Some(("dominance", _)) => dirs.blind(),
        Some((rule, _)) => return Err(format!("--raise: unknown rule {rule}")),
    }
    Ok(if solver::check::check_bound(&q.p, &legality, &b, &dirs, samples)? { 0 } else { 1 })
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let done = match args.first().map(String::as_str) {
        Some("score") => score(&args[1..]).map(|_| 0),
        Some("solve") => solve(&args[1..]),
        _ => Err("usage: lean score|solve [--model <file>]".into()),
    };
    std::process::exit(done.unwrap_or_else(|e| {
        eprintln!("lean: {e}");
        1
    }));
}
