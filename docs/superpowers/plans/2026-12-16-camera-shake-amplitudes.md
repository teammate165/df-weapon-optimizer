# Camera Shake Amplitudes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show ADS and hip-fire camera shake as amplitudes (vertical and horizontal) from DeltaForceAPI, and accept them as stat limits in every solver.

**Architecture:** A Python tool writes `data/deltaforceapi_camera_shake.json`. `apply_local_overlays` puts each weapon's entry on the pack as `cameraShakeProfile`. Four entries in the detailed-stat registry multiply its amplitudes by the build's shake factors, and every consumer reads the registry.

**Tech Stack:** Python 3.11, Node 24 ES modules, Rust (unchanged).

**Spec:** `docs/superpowers/specs/2026-12-16-camera-shake-amplitudes-design.md`

## Global Constraints

- Lowest Recoil's score, weights and camera term do not change.
- No per-weapon special cases. A weapon without API data simply has no profile.
- Amplitude = `wholeAmplitude × Σ percent_i × (|amplitudeMin_i| + |amplitudeMax_i|) / 2`. Unit label: `units`.
- Vertical = pitch × `GRecoil_VShake`, horizontal = yaw × `GRecoil_HShake`, in both ADS and hip fire.
- Don't commit unless the user asks (`push-source` skill).

## Review Focus

- A weapon without a profile (AN-94): the rows are absent, a limit is ignored and reported, and the Camera Stability × row is still shown. Pinned in Task 3 and Task 4.
- A profile whose `percent` list is shorter than its bands: the tool refuses it rather than guessing. Pinned in Task 1.
- Shake that differs between modes: the tool refuses it. Pinned in Task 1.
- Parts with an additive (`Mult_A`) shake effect (one exists): the kernel's `value()` folds it, and the registry test checks the evaluator path. Run in Task 3.
- Accelerated model hash changes: the standing benchmark baseline must still pass `verify_accelerated`. Task 5.

---

### Task 1: Profile builder tool and data file

**Files:**
- Create: `tools/build_camera_shake_profiles.py`
- Create: `data/deltaforceapi_camera_shake.json` (generated)
- Test: `tests/test_camera_shake_profiles.py`

**Interfaces:**
- Produces: `amplitude(axis: dict) -> float` and `profile_from_detailed(detailed: dict) -> dict | None`, which returns `{ads: {pitch, yaw}, hip: {pitch, yaw}}` or None when `adsRecoil` is missing. Each axis is the API object plus `amplitude`.
- File shape: `{"source": "DeltaForceAPI GetItemWeapon", "fetched_at": ISO, "profiles": {catalogWeaponId: profile}}`.

- [ ] Step 1: Tests. `test_amplitude_m4a1` checks the M4A1 ADS pitch (`wholeAmplitude 1, min [0.55,0.7], max [0.65,0.8], percent [0.7,0.3]`) gives 0.645 and the yaw (4 bands from the M4A1 response) gives 0.2685, within 1e-12. `test_refuses_band_mismatch` raises ValueError when `percent` has a different length from the bands. `test_no_ads_recoil` checks an empty `detailedStats` gives None. `test_data_file` checks the committed file covers the 66 weapons and lacks `18010000052`, `18010000049` and `18050000033`.
- [ ] Step 2: `python -m unittest discover -s tests -p test_camera_shake_profiles.py` fails (no module).
- [ ] Step 3: Implement. `main()` reads `item_map.json`'s weapons and calls `dfapi.py GetItemWeapon` per weapon × mode (subprocess, 4 threads). It raises when a weapon's profile differs between modes, and writes the file sorted, `indent=1`, `newline='\n'`.
- [ ] Step 4: Run the tool (needs `DF_API_KEY`), then the tests pass.

### Task 2: Pack overlay

**Files:**
- Modify: `tools/sync_dfttk_database.py` (`apply_local_overlays`, plus a cached loader next to `firing_kick_profiles()`)
- Test: `tests/test_camera_shake_profiles.py`

**Interfaces:**
- Produces: `pack['cameraShakeProfile']`, the file's profile for that weapon, absent when none.

- [ ] Step 1: Test `test_pack_overlay`: `builder_server.pack('18010000001')['cameraShakeProfile']['ads']['pitch']['amplitude'] == 0.645`, and `'cameraShakeProfile' not in pack('18010000052')`.
- [ ] Step 2: Run it and see it fail.
- [ ] Step 3: Add `camera_shake_profiles()` (`functools.cache`, reads the data file) and the overlay line.
- [ ] Step 4: The test passes.

### Task 3: Registry entries

**Files:**
- Modify: `builder/detailed-stats.mjs`
- Test: `tests/detailed_stat_registry.mjs`, `tests/stat_directions.mjs`, `tests/detailed_stat_limit_order.mjs` (existing; they iterate the registry)

**Interfaces:**
- Produces: stat ids `adsCameraShakeVertical`, `adsCameraShakeHorizontal`, `hipCameraShakeVertical`, `hipCameraShakeHorizontal`, at paths `stability.<id>`, with `direction: 'max'`, `requires: ['cameraShakeProfile']`, `feeds: {stability: 'higher'}`. Source `cameraShake: {object: ['cameraShakeProfile']}`. `detailedStatRequirements.cameraShakeProfile = 'camera-shake data'`.

- [ ] Step 1: In `tests/detailed_stat_registry.mjs`, add asserts: on the M4A1 stock build `adsCameraShakeVertical === 0.645`, and with the FFC (`13130000224`) mounted it equals `0.645 * 0.84` bit for bit with the evaluator; AN-94's `ignoredStatIds` include all four.
- [ ] Step 2: Rebuild the export (`python tools/build_github_pages.py`) and run `node tests/detailed_stat_registry.mjs .scratch/github-pages-site/data`. It fails on the unknown ids.
- [ ] Step 3: Add the entries: value `['mul', read('cameraShake', phase, axis, 'amplitude'), value(target, num(1))]`.
- [ ] Step 4: The registry, stat-direction and limit-order tests pass.

### Task 4: Builder display

**Files:**
- Modify: `builder/stat-definitions.js`, `builder/app.js` (`renderCalibrationSummary`)
- Test: `tests/part_comparisons.mjs`, or the existing test that covers `statRowPlan`

**Interfaces:**
- Consumes: the Task 3 paths.

- [ ] Step 1: Test: `statRowPlan` with both snapshots carrying `stability.adsCameraShakeVertical` hides `stability.fireCameraStability`. Without it, `fireCameraStability` stays visible.
- [ ] Step 2: The test fails.
- [ ] Step 3: Define the four rows, labelled `ADS vertical camera shake`, `ADS horizontal camera shake`, `Hip-fire vertical camera shake` and `Hip-fire horizontal camera shake`, unit `units`, better -1, placed before `fireCameraStability`. Add the hide rule. The calibration summary shows `stability.adsCameraShakeVertical` when it's finite in both snapshots, else `fireCameraStability`.
- [ ] Step 4: The test passes.

### Task 5: Whole-tree verification and docs

**Files:**
- Modify: `docs/recoil/absolute_kick_and_sway_sources.md` (camera amplitude source found), `.claude/skills/deltaforce-api/SKILL.md` (tool and file), `TODO.md` if an item covers camera amplitudes

- [ ] Step 1: `python tools/run_tests.py --data` is green, apart from the known failures it lists.
- [ ] Step 2: `node tools/verify_accelerated.mjs` passes. The benchmark certificates are unchanged because the score is unchanged.
- [ ] Step 3: Local preview (`local-preview` skill). Load the M4A1, see the four rows in the Stability card with the FFC changing them, and load the AN-94 to see Camera Stability × instead.
- [ ] Step 4: Update the docs.
