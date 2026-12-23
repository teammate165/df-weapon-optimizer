# dfttk stat calculator (saved copy)

Unmodified JavaScript from dfttk.com, recorded by 2026-11-13, that turns a weapon pack and a build into stats. URLs and SHA-256 are in `data/calibration/reference_checks.json`. Its licence is unknown: the code belongs to dfttk's authors.

- `python tools/verify_calibration_reference.py` builds the runtime in `.scratch/calibration-check/` from these files.
- `python tools/check_calculator.py` compares them with the version dfttk serves now (game update checklist).
