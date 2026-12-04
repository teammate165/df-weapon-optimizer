---
status: accepted
---

# Accelerated solver: GPU work in WGSL through wgpu, not CUDA

The Accelerated solver began as a "CUDA-accelerated" local solver. On 2026-12-05 we decided that its GPU stages are written in WGSL and run locally through `wgpu`. The rule is to make local tests fastest without making it a pain to port winning ideas back to the live site, and GitHub Pages runs WebGPU, not CUDA. One kernel source then serves both. The GPU is a hybrid filter, never the sole certifier:

- it prunes frontier batches with 32-bit bounds widened outward by explicit ulps;
- it proposes incumbents for the CPU to re-score;
- the CPU decides close cases and scores and replays the witness in 64-bit.

## Considered options

- **CUDA (C++/CUDA, or Rust + `cudarc`).** This was the research recommendation before the port-back rule. It has a higher peak on the RTX 3070 Ti and directed-rounding instructions (`_rd`/`_ru`), but no live counterpart. It is still allowed for one stage at a time, and only for a measured win that WebGPU can't match.
- **GPU as the sole certifier.** Rejected: 64-bit maths runs at 1/64 speed on this GPU.
- **GPU suggests builds only, never prunes.** Rejected: safe, but it leaves the dominant cost untouched (the mount bound, 47–81% of worker CPU).

## Consequences

- WGSL has no rounding-mode control, so bounds are made safe by widening each result by a fixed number of ulps, which is slightly looser than directed rounding.
- The solver must certify with the GPU off, and its certificates must be identical with the GPU on.
- The CPU search must also have a message-passing form, because browsers on Pages get no SharedArrayBuffer.
- The CUDA Toolkit is not a prerequisite.

Decision record: `.scratch/solver-rebuild/issues/04-gpu-role-in-certification.md` (local).
