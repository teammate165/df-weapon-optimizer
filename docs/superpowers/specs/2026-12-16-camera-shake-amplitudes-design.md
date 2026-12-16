# Camera shake amplitudes from DeltaForceAPI (design, 2026-12-16)

## Intent

The user ruled that DeltaForceAPI is the source of truth where it disagrees with dfttk (2026-12-16). The API's `GetItemWeapon` gives each weapon's raw camera shake profile, which our catalog lacks. Today we only have the parts' relative factors (`GRecoil_HShake`, `GRecoil_VShake`, shown as Camera Stability ×). Show camera shake as real amplitudes, for ADS and hip fire, and make them available as stat limits in every solver.

## Goals, non-goals

- Goal: four detailed stats: ADS and hip-fire camera shake, vertical (pitch) and horizontal (yaw). They show in the Stability card and work as stat limits in Coordinate passes, Exact ordinary and Accelerated.
- Non-goal (user, 2026-12-16): Lowest Recoil's score is unchanged. Its camera term, weights and every existing score stay as they are, and camera shake stays out of the default score.
- Non-goal: hold-breath, movement and hit sway stay as they are.
- Anti-goal: per-weapon special cases.

## Approaches

1. **Registry entries over a pack overlay (picked).** A data file holds the API profiles. `apply_local_overlays` adds it to each pack as `cameraShakeProfile`, the way `firingKickProfile` gets in. Four entries in `builder/detailed-stats.mjs` multiply the weapon's mean band amplitude by the build's shake factor. The registry carries them to the UI, limits, Node bounds, the Accelerated exporter and Rust with no per-solver code.
2. Change Lowest Recoil's camera term to amplitude-weighted. Rejected: the user kept the score unchanged.
3. Fetch the API at runtime. Rejected: the site never holds the key, and solves must be reproducible from the export.

## Design

- **Data:** `tools/build_camera_shake_profiles.py` (needs `DF_API_KEY`) calls `GetItemWeapon` for every weapon in `item_map.json` in all three modes. It refuses if a weapon's shake differs between modes; none did on 2026-12-16. It writes `data/deltaforceapi_camera_shake.json` as `{source, fetched_at, profiles: {weaponId: {ads: {pitch, yaw}, hip: {pitch, yaw}}}}`. Each axis keeps the API fields as returned and adds `amplitude`.
- **Amplitude:** `wholeAmplitude × Σ percent_i × (|amplitudeMin_i| + |amplitudeMax_i|) / 2`, the expected absolute shake per shot. M4A1 ADS: pitch 0.645, yaw 0.2685. The units are the API's own, not confirmed as degrees, so they display as `units`.
- **Weapons without data** (AN-94, RM277, SVCH: empty `detailedStats`) get no profile. Their rows are absent, a limit on them is ignored and reported through `requires: ['cameraShakeProfile']`, and the Camera Stability × row stays.
- **Factor:** parts carry only `GRecoil_VShake` and `GRecoil_HShake`, with no hip-specific target, so both phases use them: vertical = pitch × `GRecoil_VShake`, horizontal = yaw × `GRecoil_HShake`.
- **Registry:** `adsCameraShakeVertical`, `adsCameraShakeHorizontal`, `hipCameraShakeVertical`, `hipCameraShakeHorizontal`, at path `stability.*`, `direction: 'max'`, `feeds: {stability: 'higher'}` (attribute 6 maps to both shake targets). There is a new `read` source, `cameraShake: {object: ['cameraShakeProfile']}`.
- **Display:** `builder/stat-definitions.js` defines the four rows in the Stability group. `statRowPlan` hides `stability.fireCameraStability` when both snapshots have the amplitudes. The calibration summary shows ADS vertical shake in place of Camera Stability where it exists.

## Left to the builder

- Test wiring: registry self-checks, the stat-direction guardrail, the limit-order test, the Accelerated differential test and the oracle fixtures all iterate the registry; run them.
- Rebuild the Pages export through `build_github_pages.py`, never by hand.

## Also decided 2026-12-16

- The three panel-stat "disagreements" (SV-98 and R93 handling, 725 range) are not disagreements. The API reports `displayAttrValues`, which the packs already carry and the builder already shows (49, 57, 15). Our SQLite `weapon_mode_stats` columns hold `mainAttrValues`. Nothing to port.
- The HVK Monolith Magazine has no firing schedule in the API: only the effect name "+Gradual fire rate increase", with `fireRateIntervalMultiplier: 0` and neutral `detailedStats`. Our provisional 450→626 RPM ramp stays.
