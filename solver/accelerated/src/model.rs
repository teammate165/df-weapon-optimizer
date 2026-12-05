//! The model written by `tools/accelerated_model.mjs` (schema 3). Parsed with `serde_json` `float_roundtrip`.
use serde::Deserialize;
use std::collections::HashMap;

pub const SCHEMA: u32 = 3;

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

#[derive(Deserialize, Debug, Default)]
pub struct Phase {
    pub horizontal: Option<Vec<Option<f64>>>,
    pub vertical: Option<Vec<Option<f64>>>,
    pub horizontal_scale: Option<f64>,
    pub vertical_scale: Option<f64>,
}

#[derive(Deserialize, Debug)]
pub struct RecoilProfile {
    pub continuous: Option<Phase>,
    pub single: Option<Phase>,
    pub r#loop: Option<Phase>,
}

#[derive(Deserialize, Debug)]
pub struct Fallbacks {
    pub kick_random: f64,
    pub kick_spring: f64,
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
    pub fire_rate_mode_burst: bool,
    pub fire_interval: Option<f64>,
    pub fire_cd: Option<f64>,
    pub fire_delay_time: Option<f64>,
    pub chamber_time: Option<f64>,
    pub burst_count: Option<f64>,
    pub burst_fire_cd: Option<f64>,
    pub burst_fire_interval: Option<f64>,
    pub auto_fire_single_interval: Option<f64>,
}

#[derive(Deserialize, Debug)]
pub struct FireControl {
    pub supported_modes: Vec<String>,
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
    pub single: Option<bool>,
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

/// Gun Stability scale fallbacks (`addGunStability`: `randomKickScale || 1` and so on).
#[derive(Deserialize, Debug, Clone, Copy)]
pub struct RmsFallbacks {
    pub random: f64,
    pub spring: f64,
    pub reference: f64,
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
    pub aiming_ads_seconds: HashMap<String, Option<f64>>,
    pub profile_ids: HashMap<String, Vec<String>>,
    pub fallbacks: Fallbacks,
    pub fire_control: FireControl,
    pub pattern: Pattern,
    pub baseline: HashMap<String, serde_json::Value>,
    pub mounts: Mounts,
    /// The pack's raw `firingKickProfile` (Gun Stability RMS); None when the pack has none.
    pub firing_kick: Option<serde_json::Value>,
    pub rms_fallbacks: RmsFallbacks,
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
