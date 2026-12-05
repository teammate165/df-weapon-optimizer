//! `accelerated score [--model <file>]`: NDJSON scoring service.
//! stdin: the model JSON on the first line (unless --model is given), then one request per line:
//!   {"id": any, "config": [{"slotPath": "...", "itemId": "..."}], "tunes": {path: {tuneId: value}},
//!    "weights": [["pattern", 0.5], ["camera", 0], ["kick", 0.5]]}
//! stdout: one result per request: {"id", "ok": true, "loss", "handling", "cost", "components", "mounted"}
//! or {"id", "ok": false, "error"}. Logs go to stderr. Exit 1 on a model error.
use accelerated::fold::Tunes;
use accelerated::model::Model;
use accelerated::scorer::Prepared;
use serde::Deserialize;
use serde_json::{json, Value};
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

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) != Some("score") {
        return Err("usage: accelerated score [--model <file>] < requests.ndjson".into());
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
                match prepared.score(&config, &request.tunes, &request.weights) {
                    Ok(s) => {
                        let nodes = &prepared.model.mounts.nodes;
                        json!({"id": request.id, "ok": true, "loss": s.loss, "handling": s.handling, "cost": s.cost,
                            "components": {"pattern": s.components.pattern, "camera": s.components.camera,
                                "kick": s.components.kick, "ads_seconds": s.components.ads_seconds,
                                "sprint_to_fire_seconds": s.components.sprint_to_fire_seconds,
                                "horizontal_speed": s.components.horizontal_speed},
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
