# Handoff (2026-12-20, evening): client data adoption, what is left

Read first: `.claude/skills/client-data/SKILL.md` and the TODO.md item "Adopt client data as the primary source". The project is in a **research phase**: the live site is frozen, so don't deploy. Research solves use Operations (`sol`) and the Rust Accelerated solver. Node Exact ordinary is being retired: no Node solver work.

## State

- **Committed on `source`, not pushed** (since `9366028`):
  - gating-aware decision order in the Accelerated solver (QJB 201 ×24 at 1 thread);
  - Node TODO items dropped;
  - names verified against the client's English localization (`tools/import_client_names.py`);
  - client imports: random recoil ranges (carried, not modeled), ammo, damage, movement, camera shake (DeltaForceAPI shake retired) and weapon attributes (`tools/import_client_weapons.py`);
  - audits: main-stat curves (`tools/audit_client_curves.py`) and calibration (`tools/audit_client_tunes.py`), both identical.
- **Gates on the last export:** `run_tests.py --data` OK, `verify_accelerated` 13/13, certificates unchanged.
- **Uncommitted files belong to the user; leave them:** `.claude/skills/deltaforce-api/{SKILL.md,reference/api.yaml,scripts/dfapi.py}`, `dfapi.json`, `docs/superpowers/plans/2026-12-07-lowest-recoil-kick.md`. The deltaforce-api `SKILL.md` still names the retired camera-shake script; the user owns that file.
- **English `.locres` files** were exported into `~/df-gamedata/export/1.103.37119.20/DeltaForce/Content/Localization` (four files, `dfx raw`).

## Next action

The adoption item is complete (2026-12-20). What remains is model work, each in its own TODO item:

1. **Done:** hit sway (camera and gun), shotgun ADS spread, pellets and the breath base come from the client. Range's X/Y factors were checked: the game does not apply them to direct targets.
2. **FS-12 pump mode:** packs model its `Single` mode consistently; scoring pump mode needs a fire-mode choice ([named limitation](mechanics/game_client_weapon_mechanics.md#fs-12-pump-mode)).
3. **Random recoil:** the model is chosen (mean drift plus a multiplier, [write-up](recoil/random_recoil.md#decision-2026-12-20)) and deferred while Lowest Recoil is kick only.
4. **Done:** compatibility, default and forced mounts, and the Detonation shop come from the client (`tools/import_client_gunsmith.py`).
5. **Refactor the solver model onto the client fields.**

## Evidence

- Mechanics doc: `docs/mechanics/game_client_weapon_mechanics.md`, sections on part effects, rows, ammo, damage, movement, weapon attributes, curves and calibration.
- Gating-order experiment: `.scratch/solver-rebuild/research/16-gating-decision-order.md` and `16-evidence/` (local).
- Random recoil measurements: `.scratch/random-recoil/` (local).
