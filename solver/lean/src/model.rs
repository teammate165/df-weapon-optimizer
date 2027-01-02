//! The model written by `tools/rust_model.mjs` (schema 8). Parsed with `serde_json` `float_roundtrip`.
use serde::Deserialize;
use std::collections::HashMap;

pub const SCHEMA: u32 = 20;

#[derive(Deserialize, Debug, Clone)]
pub struct Stamp {
    pub schema: u32,
    pub runtime_hash: Option<String>,
    pub data_version: Option<String>,
    pub data_hash: String,
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Modifier {
    Set,
    Add,
    MultA,
    MultC,
    None,
}

#[derive(Deserialize, Debug)]
pub struct RefWrite {
    pub key: String,
    pub value: String,
}

#[derive(Deserialize, Debug)]
pub struct Op {
    pub writes: Vec<u32>,
    pub modifier: Modifier,
    pub value: f64,
    pub laser: Option<u32>,
    pub reference: Option<RefWrite>,
}

#[derive(Deserialize, Debug)]
pub struct Rule {
    pub mode: String,
    pub shots: Option<f64>,
    pub rpm: Option<f64>,
    pub sustained_rpm: Option<f64>,
    pub inter_burst_ms: Option<f64>,
    pub scale_with_rate: bool,
    pub interval_scales: Option<Vec<Option<f64>>>,
    pub sustained_scale: Option<f64>,
}

#[derive(Deserialize, Debug)]
pub struct RawRule {
    pub raw_mode: Option<String>,
    pub rule: Option<Rule>,
}

#[derive(Deserialize, Debug)]
pub struct Override {
    pub requires: Vec<String>,
    pub supported_modes: Option<Vec<String>>,
    pub schedule_policy: Option<String>,
    pub rules: Option<Vec<RawRule>>,
    pub has_rules: bool,
    pub trigger_delay_modifier_ms: f64,
    pub fire_rate: f64,
    /// `Number(baseStatModifiers[key]) || 0` per key (detailed stats' `override_product`).
    pub base_stat_modifiers: HashMap<String, f64>,
}

#[derive(Deserialize, Debug)]
pub struct Item {
    pub ops: Vec<Op>,
    pub tune_ids: Vec<String>,
    pub bound_ammo: bool,
    pub r#override: Option<Override>,
    pub unmodeled: bool,
}

#[derive(Deserialize, Debug)]
pub struct CurvePoint {
    pub input: f64,
    pub output: f64,
    pub cubic: bool,
    pub leave: Option<f64>,
    pub arrive: Option<f64>,
}

#[derive(Deserialize, Debug)]
pub struct TuneFunction {
    pub writes: Vec<u32>,
    pub modifier: Modifier,
    pub curve: Option<String>,
    pub velocity: bool,
}

#[derive(Deserialize, Debug)]
pub struct Control {
    pub tune_id: String,
    pub present: bool,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub default_value: f64,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub notch: Option<f64>,
    #[serde(default)]
    pub grid: Vec<f64>,
    #[serde(default)]
    pub functions: Vec<TuneFunction>,
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MappingType {
    Absolute,
    AbsoluteThenScale,
    Delta,
    DeltaThenScale,
}

#[derive(Deserialize, Debug)]
pub struct Mapping {
    pub main: u32,
    pub main_base: f64,
    pub r#type: MappingType,
    pub target: u32,
    pub curve: String,
    pub anchor: f64,
}

#[derive(Deserialize, Debug)]
pub struct ProfileTargets {
    pub missing: HashMap<String, f64>,
    pub profiles: HashMap<String, HashMap<String, f64>>,
}

#[derive(Deserialize, Debug)]
pub struct BaseTargets {
    pub fixed: HashMap<String, f64>,
    pub by_reference: HashMap<String, ProfileTargets>,
}

#[derive(Deserialize, Debug, Default, Clone)]
/// One `WeaponRecoilTable` section; the serde names are the client's fields (as are the other renamed fields below).
pub struct Phase {
    #[serde(rename = "HorizontalRecoils")]
    pub horizontal: Option<Vec<Option<f64>>>,
    #[serde(rename = "VerticalRecoils")]
    pub vertical: Option<Vec<Option<f64>>>,
    #[serde(rename = "HorizontalScale")]
    pub horizontal_scale: Option<f64>,
    #[serde(rename = "VerticalScale")]
    pub vertical_scale: Option<f64>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct RecoilProfile {
    #[serde(rename = "ContinueShootRecoil")]
    pub continuous: Option<Phase>,
    #[serde(rename = "SingleOrBurstShootRecoil")]
    pub single: Option<Phase>,
    #[serde(rename = "ContinueShootRecoilLoop")]
    pub r#loop: Option<Phase>,
    /// Random recoil's pattern multiplier [H, V] (`tools/timed_recoil.mjs` `randomMultipliers`; 1 without a chart).
    pub random: [f64; 2],
    /// How long a shot pushes the aim before it recovers; None: no recovery.
    pub ease_ms: Option<f64>,
    /// ADS camera-shake amplitude [pitch, yaw] of this row (`tools/perceived_recoil.mjs` `shakeSquared`).
    pub shake: [f64; 2],
}

/// `tools/perceived_recoil.mjs`: the per-weapon scale of the perceived recoil score and the reference kick.
#[derive(Deserialize, Debug)]
pub struct Perceived {
    pub pattern_scale: f64,
    /// The stock weapon's `Components::string_ms`, or 19 of its recoil push times if shorter.
    pub string_ms: f64,
    /// "amplitude" (the ADS row's amplitudes times the multipliers) or "multiplier" (the multipliers alone).
    pub shake_form: String,
    pub shake_scale: f64,
    pub kick2_ref: f64,
    pub kick_to_units2: f64,
    /// `kickFade`: the stock build's `Components::string_ms`, 19 of the weapon's kick fade times (0: no fade) and the rate.
    pub stock_string_ms: f64,
    pub fade_ms: f64,
    pub fade_rate: f64,
    /// Lowest Recoil's default weights (`builder/optimizer_weights.mjs`): the Custom `perceivedRecoil` entry's.
    pub default_weights: HashMap<String, f64>,
}

#[derive(Deserialize, Debug)]
pub struct Fallbacks {
    pub kick_random: f64,
    pub kick_spring: f64,
    #[serde(rename = "SprintToFireSpeed")]
    pub sprint_to_fire: f64,
}

#[derive(Deserialize, Debug)]
pub struct WeaponFireProfile {
    pub supported_modes: Option<Vec<String>>,
    pub rules: Vec<RawRule>,
    pub schedule_status: Option<String>,
    pub trigger_delay_ms: f64,
    pub display_fire_rate_rpm: Option<f64>,
}

#[derive(Deserialize, Debug)]
pub struct Sdk {
    #[serde(rename = "FireRateMode")]
    pub fire_rate_mode: Option<String>,
    #[serde(rename = "FireInterval")]
    pub fire_interval: Option<f64>,
    #[serde(rename = "FireCD")]
    pub fire_cd: Option<f64>,
    #[serde(rename = "FireDelayTime")]
    pub fire_delay_time: Option<f64>,
    #[serde(rename = "ChamberTime")]
    pub chamber_time: Option<f64>,
    #[serde(rename = "BurstFireBulletCount")]
    pub burst_count: Option<f64>,
    #[serde(rename = "BurstFireCD")]
    pub burst_fire_cd: Option<f64>,
    #[serde(rename = "BurstFireInterval")]
    pub burst_fire_interval: Option<f64>,
    #[serde(rename = "AutoFireSingleInterval")]
    pub auto_fire_single_interval: Option<f64>,
}

#[derive(Deserialize, Debug)]
pub struct FireControl {
    #[serde(rename = "SuppportFireModes")]
    pub supported_modes: Vec<String>,
    #[serde(rename = "FireInterval")]
    pub fire_interval_seconds: f64,
    pub burst_count: Option<f64>,
    pub profile: Option<WeaponFireProfile>,
    pub unmodeled_weapon: bool,
    pub sdk: Option<Sdk>,
}

#[derive(Deserialize, Debug)]
pub struct Pattern {
    pub kind: String,
    pub chart: Option<bool>,
    pub shots: Option<f64>,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(untagged)]
pub enum Ref {
    Const(f64),
    Var(String),
}

#[derive(Deserialize, Debug)]
pub struct Player {
    pub path: String,
    pub item: String,
    pub var: Ref,
    pub cost: Option<f64>,
    /// What the part counts as when two builds are compared (`tools/build_difference.mjs`); None: never counts.
    pub family: Option<String>,
    pub label: Option<String>,
}

#[derive(Deserialize, Debug)]
pub struct Node {
    pub path: String,
    pub item: String,
    pub host: String,
    pub socket_id: i64,
    pub equipped: Ref,
    pub default_mounted: Ref,
    pub active: Ref,
    pub controls: String,
}

#[derive(Deserialize, Debug)]
pub struct Slot {
    pub path: String,
    pub socket_id: i64,
    pub nodes: Vec<usize>,
}

#[derive(Deserialize, Debug)]
pub struct Group {
    pub key: String,
    pub path: String,
    pub host: String,
    pub slots: Vec<Slot>,
}

#[derive(Deserialize, Debug)]
pub struct BoolNode {
    pub kind: String,
    pub args: Vec<Ref>,
}

/// One linear constraint `Σ coefficient·variable (sense) bound` over purchase and Boolean variables.
#[derive(Deserialize, Debug)]
pub struct Constraint {
    pub name: String,
    pub terms: Vec<(String, f64)>,
    pub sense: String,
    pub bound: f64,
}

#[derive(Deserialize, Debug)]
pub struct Mounts {
    pub budget: Option<f64>,
    pub constraints: Vec<Constraint>,
    pub players: Vec<Player>,
    pub nodes: Vec<Node>,
    pub groups: Vec<Group>,
    pub booleans: HashMap<String, BoolNode>,
}

/// `tools/kick_score.mjs` `kickCoefficients`: kick = H*H + V*V, H = gH*((h.random*R + h.spring*S) + h.constant).
#[derive(Deserialize, Debug)]
pub struct KickScore {
    pub form: String,
    pub reference: f64,
    pub fallbacks: KickPair,
    pub h: KickPair,
    pub v: KickPair,
    /// The coefficients per firing-animation row parts can select; None when no part selects one.
    #[serde(default)]
    pub row: Option<KickRow>,
}

/// A random/spring pair of the kick score, with the gun-kick form's constant (0 in the felt form).
#[derive(Deserialize, Debug, Clone, Copy)]
pub struct KickPair {
    pub random: f64,
    pub spring: f64,
    #[serde(default)]
    pub constant: f64,
    /// What a chart pattern adds per unit of steady upward kick (`tools/kick_score.mjs` `steadyClimb`); 0 on every other axis and pattern.
    #[serde(default)]
    pub climb: f64,
}

/// One row's coefficients.
#[derive(Deserialize, Debug, Clone, Copy)]
pub struct KickAxes {
    pub h: KickPair,
    pub v: KickPair,
}

/// `kickCoefficients` `row`: the row target, the weapon's own row (its coefficients are `KickScore::h`/`v`) and the
/// coefficients of every other row a part can select, by row id.
#[derive(Deserialize, Debug)]
pub struct KickRow {
    pub target: String,
    pub own: f64,
    pub variants: HashMap<String, KickAxes>,
}

impl KickScore {
    /// The coefficients of the build's row (`tools/kick_score.mjs` `rowCoefficients`).
    pub fn axes_at(&self, id: f64) -> Result<KickAxes, String> {
        match &self.row {
            Some(row) if id != row.own => row.variants.iter().find(|(k, _)| k.parse::<f64>().ok() == Some(id)).map(|(_, a)| *a)
                .ok_or_else(|| format!("No kick coefficients for firing-animation row {id}")),
            _ => Ok(KickAxes { h: self.h, v: self.v }),
        }
    }

    /// The coefficients of every row with an id in `[lo, hi]` (`tools/kick_score.mjs` `boxRows`).
    pub fn axes_in(&self, lo: f64, hi: f64) -> Vec<KickAxes> {
        let own = self.row.as_ref().map_or(f64::NAN, |r| r.own);
        let mut sets: Vec<KickAxes> = Vec::new();
        if self.row.is_none() || (lo <= own && own <= hi) {
            sets.push(KickAxes { h: self.h, v: self.v });
        }
        if let Some(row) = &self.row {
            for (id, axes) in &row.variants {
                if let Ok(id) = id.parse::<f64>() {
                    if lo <= id && id <= hi {
                        sets.push(*axes);
                    }
                }
            }
        }
        sets
    }

    /// The least coefficients over every row; None when there is none.
    pub fn least_axes(&self) -> Option<KickAxes> {
        let sets = self.axes_in(f64::NEG_INFINITY, f64::INFINITY);
        let least = |f: &dyn Fn(&KickAxes) -> f64| sets.iter().map(f).fold(f64::INFINITY, f64::min);
        let pair = |h: bool| {
            let p = move |a: &KickAxes| if h { a.h } else { a.v };
            KickPair { random: least(&|a| p(a).random), spring: least(&|a| p(a).spring), constant: least(&|a| p(a).constant), climb: least(&|a| p(a).climb) }
        };
        if sets.is_empty() { None } else { Some(KickAxes { h: pair(true), v: pair(false) }) }
    }
}

#[derive(Deserialize, Debug)]
pub struct Model {
    pub schema: u32,
    pub stamp: Stamp,
    pub weapon_id: String,
    pub mode: String,
    pub targets: Vec<String>,
    pub weapon_ops: Vec<Op>,
    pub items: HashMap<String, Item>,
    pub curves: HashMap<String, Vec<CurvePoint>>,
    pub controls: HashMap<String, Vec<Control>>,
    pub mappings: Vec<Mapping>,
    pub base_targets: BaseTargets,
    pub references: HashMap<String, Option<String>>,
    pub recoil_profiles: HashMap<String, RecoilProfile>,
    /// Each aiming profile's `AimingOnAnimTime`.
    #[serde(rename = "AimingOnAnimTime")]
    pub aiming_ads_seconds: HashMap<String, Option<f64>>,
    pub profile_ids: HashMap<String, Vec<String>>,
    pub fallbacks: Fallbacks,
    pub fire_control: FireControl,
    pub pattern: Pattern,
    pub baseline: HashMap<String, serde_json::Value>,
    /// Lowest Recoil kick coefficients (`tools/kick_score.mjs`).
    pub kick_score: KickScore,
    /// The recovery spring per axis [H, V], each [Hz, damping ratio], and the fitted delay before it acts (`chart::recovery_factor`).
    pub recovery: [[f64; 2]; 2],
    pub recovery_delay_ms: f64,
    /// Perceived recoil scale (`tools/perceived_recoil.mjs`).
    pub perceived: Perceived,
    pub mounts: Mounts,
    /// Every registered detailed stat (`builder/detailed-stats.mjs`) the Rust solver supports.
    pub detailed_stats: Vec<DetailedStat>,
    /// Raw main-attribute bases by id ("2".."6"); null when absent (`Number(n) || 0` applies).
    pub main_attr_bases: HashMap<String, Option<f64>>,
    /// How raising each main stat alone moves each reader of a request (`tools/stat_directions.mjs`), for patch
    /// packages' dominance layer.
    pub stat_directions: StatDirections,
}

/// A reader's direction per main stat key ("control", ...): "higher", "lower", "ignore" or "any".
pub type Reader = HashMap<String, String>;

#[derive(Deserialize, Debug)]
pub struct StatDirections {
    /// Main stat key -> attribute id ("control" -> "3").
    pub main_stat_ids: HashMap<String, String>,
    /// Lowest Recoil's objectives in lexicographic order; None when undeclared (every stat `any`).
    pub objectives: Option<Vec<Reader>>,
    pub pattern: Reader,
    pub floors: HashMap<String, Reader>,
    pub detailed: HashMap<String, Reader>,
    /// False: this pack's attribute rule for the stat differs from the declared shapes, so the stat is `any`.
    pub rule_matches: HashMap<String, bool>,
}

/// One detailed stat: a request may limit it (`stat_limits`).
#[derive(Deserialize, Debug)]
pub struct DetailedStat {
    pub id: String,
    /// "max": value <= limit; "min": value >= limit.
    pub direction: String,
    /// False when the pack lacks data the stat requires: a limit on it is ignored and reported.
    pub available: bool,
    pub value: StatExpr,
}

/// A detailed stat's computation (the registry expression, compiled by the exporter; `stats.rs` interprets it).
/// `None` numbers are JavaScript `undefined`.
#[derive(Deserialize, Debug, Clone)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum StatExpr {
    Const { value: Option<f64> },
    /// The kernel's `value(target, fallback)`.
    Value { target: u32, fallback: Box<StatExpr> },
    /// Pack data by the build's resolved reference `reference` (profile id -> value).
    Read { reference: String, values: HashMap<String, Option<f64>> },
    /// Pack data by the build's firing-animation row (`target`'s value, `own` when no part writes it): `own_value`
    /// for the weapon's own row, `values` by row id for the rows parts select.
    RowRead { target: u32, own: f64, own_value: Option<f64>, values: HashMap<String, Option<f64>> },
    Or { args: Vec<StatExpr> },
    Add { args: Vec<StatExpr> },
    Mul { args: Vec<StatExpr> },
    Div { args: Vec<StatExpr> },
    Fround { args: Vec<StatExpr> },
    Floor { args: Vec<StatExpr> },
    Abs { args: Vec<StatExpr> },
    /// `base ? x / base : 1`, `base` being x on the stock build without tactical effects.
    RatioToBase { args: Vec<StatExpr>, base: Option<f64> },
    /// Product of (1 + modifier) over the applied special-fire overrides, in kernel order.
    OverrideProduct { field: String },
    /// The ADS chart's span over its first `shots` on axis "x" or "y" (`tools/recoil_span.mjs`); `args` are that axis'
    /// recoil values for full auto and for a build with single shots or bursts only. `stock_single_only`: the stock build fires Single only (a converted weapon is replotted).
    RecoilSpan { axis: String, shots: usize, stock_single_only: bool, args: Vec<StatExpr> },
}

impl Model {
    /// Parse a model and refuse an unknown schema (spec §3).
    pub fn parse(text: &str) -> Result<Model, String> {
        let probe: serde_json::Value = serde_json::from_str(text).map_err(|e| format!("model is not JSON: {e}"))?;
        let schema = probe.get("schema").and_then(|v| v.as_u64());
        if schema != Some(SCHEMA as u64) {
            return Err(format!("unknown model schema {schema:?}; this solver reads schema {SCHEMA}"));
        }
        let model: Model = serde_json::from_value(probe).map_err(|e| format!("malformed model: {e}"))?;
        if model.stamp.schema != SCHEMA {
            return Err(format!("unknown stamp schema {}", model.stamp.schema));
        }
        Ok(model)
    }
}
