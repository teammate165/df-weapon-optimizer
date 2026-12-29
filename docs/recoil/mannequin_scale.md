# Recoil chart mannequin scale

The recoil chart shows the game's shooting-range dummy (`ShootingArea_Dummy_01`), rendered by `tools/import_client_pictures.py` since 2026-12-29. DFTTK's [mannequin PNG](https://dfttk.com/static/mannequin-C_1H_1qE.png), used before, shows the same dummy inside an empty border; ours is cropped to the body, so the chart multiplies the height by the body's share of that picture, 1152 / 1327, and the sizes below stay the same. The scale's source is the [DFTTK Demolition recoil simulator](https://dfttk.com/demolition/builder/recoil), which uses the same 1012×1327 image and target-stage aspect ratio.

## Source coordinate to screen conversion

The simulator loads the current [WeaponRecoilLab bundle](https://dfttk.com/static/WeaponRecoilLab-vRD7Jon4.js) and [stylesheet](https://dfttk.com/static/WeaponRecoilLab-DAy_gqgo.css). In the bundle, `M = 13.2`, `N = 34`, and `P = 1012 / 1327`. The `xe(value, axis)` helper maps recoil coordinates to stage percentages:

```text
n = N / M
yPercent = value * n
xPercent = value * n / P
```

The stage width is `P * height`, so horizontal and vertical model units use the same pixel scale. For stage height `H` and magnification `R`:

```text
pixels per model unit = H * (34 / 13.2) / 100 * R
```

The mannequin PNG is [`mannequin-C_1H_1qE.png`](https://dfttk.com/static/mannequin-C_1H_1qE.png), 1012 by 1327 pixels. The source stylesheet uses the same aspect ratio and makes the image fill its stage.

## Distance scale

The parent recoil page sets `De = 10`, `V = 0.5`, initial distance `L = 10` metres, and initial magnification `R = 1`. Its `He` expression is `clamp(De / max(1, Number(L) || 1) * V * R, 0.05, 8)`. Therefore:

```text
targetScale = clamp(10 / max(1, distanceMetres) × 0.5 × magnification, 0.05, 8)
            = clamp(5 * R / max(1, distanceMetres), 0.05, 8)
```

The source distance slider ranges from 1 to 100 m. At 1× magnification, target scale is 0.5 at 10 m (the default), 5 at 1 m, 0.25 at 20 m, and the 0.05 floor at 100 m. The image transform origin is its center. Magnification scales both target and crosshair movement until a target-scale clamp is reached; distance scales only the target.

## Chart mapping

The simulator maps each model unit to `(34 / 13.2)%` of target-stage height. With a nominal stage height `H = 210`, the fixed baseline is:

```text
210 * (34 / 13.2) / 100 = 5.40909 chart units per model unit
```

Since the mannequin stage width and image width both use the `1012 / 1327` aspect ratio, horizontal and vertical axes share that conversion.

The recoil paths auto-fit the chart to their extents. Let `p` be the chart's current SVG-units-per-model-unit fit scale. To preserve the DFTTK conversion while fitting the pattern independently, the image stage height is:

```text
stageHeightSvg = p × (100 × 13.2 / 34) × targetScale
imageHeightSvg = stageHeightSvg × 1152 / 1327
```

The image width preserves its source aspect ratio. Thus weapon and shot-count changes may make the mannequin larger or smaller in chart coordinates as the path fit changes; the distance slider scales only the mannequin. At 10 m its image canvas is half its nominal size for the current recoil fit, centered on the saved position. The mannequin may extend beyond the chart viewport; the recoil path remains fitted.

The mannequin starts at the left edge, centered vertically. Drag it to reposition it; arrow keys move it, and Shift plus an arrow uses a larger step. Position and distance persist in browser local storage. The picture has a transparent background; the chart dims it slightly so the recoil paths stay readable.

This follows DFTTK's screen-render convention. The source rendering maps model units to screen coordinates; it does not calibrate model units to physical height, degrees, or in-game screen motion. Local recoil source notes also describe these coordinates as uncalibrated source-model units: [absolute kick and sway sources](absolute_kick_and_sway_sources.md#comparison-with-the-recoil-chart). The chart has no optic magnification control, so it uses 1×.
