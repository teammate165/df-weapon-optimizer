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
use solver::legal::Legality;
use solver::model::Model;
use solver::nodes::Bounder;
use solver::request::Question;
use solver::rows::Rows;
use solver::scorer::Prepared;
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

fn solve(args: &[String]) -> Result<i32, String> {
    let (model, request) = if args.iter().any(|a| a == "--stdin") {
        let mut lines = io::stdin().lock().lines();
        let mut line = |what: &str| lines.next().ok_or(format!("--stdin: no {what} line"))?.map_err(|e| e.to_string());
        (line("model")?, line("request")?)
    } else {
        let file = flag(args, "--model").ok_or("solve needs --model <file> or --stdin")?;
        (std::fs::read_to_string(file).map_err(|e| e.to_string())?, flag(args, "--request").ok_or("solve needs --request <json>")?.to_string())
    };
    let q = Question::new(&model, &request)?;
    let p = &q.p;
    let mut legality = Legality::new(&p.model.mounts)?;
    legality.settle();
    let mut eval = q.evaluator(q.limits.clone(), q.objective.clone())?;
    let mut dirs = q.directions(&eval);
    let rows = Rows::new(p, &legality, &mut eval)?;
    let samples: usize = flag(args, "--check-bound").ok_or("only --check-bound for now")?.parse().map_err(|_| "--check-bound needs a count")?;
    // The sampling wants every build: no choice is dropped.
    let mut b = Bounder::new(p, &legality, rows, eval, q.budget()?)?;
    let order = solver::order::arrange(p, &legality, &mut b, false);
    legality.reorder(&order);
    b.bind(p, &legality);
    // --raise <rule>:<factor> makes one rule unsound, to show that the sampling notices.
    match flag(args, "--raise").map(|v| v.split_once(':').and_then(|(rule, f)| Some((rule, f.parse::<f64>().ok()?))).ok_or("--raise needs <rule>:<factor>")).transpose()? {
        None => {}
        Some(("joint", f)) => b.eval.joint.as_mut().ok_or("--raise joint: the joint kick bound is off here")?.raise(f),
        Some(("dominance", _)) => dirs.blind(),
        Some((rule, _)) => return Err(format!("--raise: unknown rule {rule}")),
    }
    Ok(if solver::check::check_bound(p, &legality, &b, &dirs, samples)? { 0 } else { 1 })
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
