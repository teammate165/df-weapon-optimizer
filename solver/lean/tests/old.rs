//! Against the old solver, on recorded questions: `QUESTIONS=<dir> cargo test --release -p lean --test old`. Without
//! QUESTIONS nothing is compared (the recordings are not in the repository).
use solver::legal::Legality;
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};

type Gone = Vec<Vec<Option<u16>>>;

/// Dominated choices, as asked and with the builds told apart.
fn new(model: &str, request: &str) -> Result<[Gone; 2], String> {
    let q = lean::request::Question::new(model, request)?;
    let mut legality = lean::legal::Legality::new(&q.p.model.mounts)?;
    legality.settle();
    let mut eval = q.evaluator(q.limits.clone(), q.objective.clone())?;
    let rows = lean::rows::Rows::new(&q.p, &legality, &mut eval)?;
    let dirs = q.directions(&eval);
    Ok([q.told_apart(), true].map(|apart| lean::reduce::dominated(&q.p.model, &legality, &rows, &dirs, apart)))
}

/// `solve` in the old `main.rs`, up to its dominated choices.
fn old(model: &str, request: &str) -> Result<[Gone; 2], String> {
    let r: serde_json::Value = serde_json::from_str(request).unwrap();
    let p = solver::scorer::Prepared::new(solver::model::Model::parse(model)?)?;
    let m = &p.model;
    let mut limits = solver::boxeval::Limits::default();
    let pairs = |key: &str| -> Vec<(String, f64)> {
        let mut v: Vec<(String, f64)> = match &r[key] {
            serde_json::Value::Object(o) => o.iter().map(|(k, v)| (k.clone(), v.as_f64().unwrap())).collect(),
            serde_json::Value::Array(a) => return a.iter().map(|x| (x[0].as_str().unwrap().into(), x[1].as_f64().unwrap())).collect(),
            _ => Vec::new(),
        };
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v
    };
    for (id, limit) in pairs("stat_limits") {
        let stat = m.detailed_stats.iter().position(|s| s.id == id).ok_or("unknown stat")?;
        if m.detailed_stats[stat].available {
            limits.stats.push(solver::stats::StatLimit { id, stat, limit, minimum: m.detailed_stats[stat].direction == "min" });
        }
    }
    for (key, minimum) in pairs("minimum_stats") {
        let main = solver::stats::FLOOR_STATS.iter().find(|(k, _)| *k == key).ok_or("unknown floor")?.1;
        let target = m.targets.iter().position(|t| *t == format!("WeaponMainAttribute.MainAttrValues.{main}")).ok_or("no target")? as u32;
        limits.floors.push(solver::stats::Floor { key, main: target, base: m.main_attr_bases.get(main).copied().flatten().unwrap_or(f64::NAN), minimum });
    }
    limits.pattern_max = r["pattern_max"].as_f64();
    limits.recoil_max = r["recoil_max"].as_f64();
    let objective = match r["objective"].is_null() {
        true => solver::objective::Objective::recoil(),
        false => solver::objective::Objective::parse(&p, &serde_json::from_value::<Vec<_>>(r["objective"].clone()).unwrap())?,
    };
    let weights: Vec<(String, f64)> = if objective.has_recoil() { solver::scorer::default_weights(&m.perceived) } else {
        ["pattern", "camera", "kick"].map(|k| (k.to_string(), r["weights"][k].as_f64().unwrap_or(0.0))).into()
    };
    let gather = |key: &str| {
        let mut v: Vec<String> = m.references.get(key).cloned().flatten().into_iter().collect();
        for x in m.items.values().flat_map(|i| &i.ops).filter_map(|o| o.reference.as_ref()) {
            if x.key == key && !v.contains(&x.value) { v.push(x.value.clone()); }
        }
        v
    };
    let reachable: HashMap<String, Vec<String>> = m.references.keys().map(|k| (k.clone(), gather(k))).collect();
    let eval = solver::boxeval::Evaluator::new(&p, &weights, (-400, 400), gather("adsRecoilProfileId"), &gather("aimingProfileId"), limits.clone(), &reachable, objective.clone())?;
    let mut legality = Legality::new(&m.mounts)?;
    legality.settle();
    let b = solver::bound::Bounder::new(&p, &legality, eval, 0.0)?;
    let dirs = solver::dominance::Directions::new(m, &b, &solver::packages::request_directions(m, &limits, &objective));
    let told = r["alternates"] == true && r["max_only"] != true && m.mode != "mp" || !r["quick"]["alternates"].is_null();
    Ok([told, true].map(|apart| solver::dominance::dominated(m, &legality, &b, &dirs, apart)))
}

/// The same choices are dominated, by the same ones.
#[test]
fn dominated_choices() {
    let Ok(dir) = std::env::var("QUESTIONS") else { return };
    let dir = std::path::Path::new(&dir);
    let files: Vec<_> = std::fs::read_dir(dir).unwrap().map(|f| f.unwrap().path()).filter(|f| f.extension().is_some_and(|e| e == "json")).collect();
    let (next, wrong, dropped, refused) = (AtomicUsize::new(0), AtomicUsize::new(0), AtomicUsize::new(0), AtomicUsize::new(0));
    std::thread::scope(|s| for _ in 0..8 {
        s.spawn(|| while let Some(file) = files.get(next.fetch_add(1, Relaxed)) {
            let q: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
            let model = std::fs::read_to_string(dir.join("models").join(format!("{}.json", q["model"].as_str().unwrap()))).unwrap();
            let request = q["request"].to_string();
            let (a, b) = (old(&model, &request), new(&model, &request));
            if let Ok(a) = &a { dropped.fetch_add(a.iter().flatten().flatten().flatten().count(), Relaxed); } else { refused.fetch_add(1, Relaxed); }
            if a.is_ok() != b.is_ok() || a.is_ok() && a != b {
                eprintln!("{}: {:?} {:?}", file.display(), a.err(), b.err());
                wrong.fetch_add(1, Relaxed);
            }
        });
    });
    println!("{} questions, twice each: {} dominated choices, {} refused by the old solver, {} differ", files.len(), dropped.load(Relaxed), refused.load(Relaxed), wrong.load(Relaxed));
    assert_eq!(wrong.load(Relaxed), 0);
}
