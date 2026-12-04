---
status: accepted
---

# Accelerated solver: one Rust core, native locally and WebAssembly for the live site

The Accelerated solver must make local proofs as fast as possible, but any win has to port back to the live GitHub Pages solver, which runs only JavaScript and WebAssembly in message-passing workers. On 2026-12-05 we chose one Rust core. Locally it is built natively, using all 24 threads, with GPU stages in WGSL through `wgpu` ([ADR 0001](0001-accelerated-solver-gpu-in-wgsl-not-cuda.md)). For the live site it compiles to WebAssembly, so porting back means shipping a module, not a rewrite. WebAssembly keeps exact 64-bit floats with no multiply-add fusion, so certificates can match bit for bit.

This is a deliberate, scoped exception to the repo's "no package manager" rule. Cargo and crates.io are allowed only inside the top-level `solver/` workspace, with versions pinned in a committed `Cargo.lock`; everything else stays plain Python and Node. The toolchain is rustup with the MSVC target plus Visual Studio Build Tools, and no CUDA Toolkit.

## Considered options

- **Rewrite in JavaScript/TypeScript on Node.** It is the easiest port-back, but probably 1.5–3× slower in tight numeric loops, and it doesn't deliver the native speed the effort exists for.
- **C++ with Emscripten and Dawn.** It reaches the same targets, but with a heavier toolchain and weaker ergonomics.
- **Rust natively plus a separate JavaScript browser version.** Two codebases would drift apart, which defeats the port-back rule.

Decision record: `.scratch/solver-rebuild/issues/05-language-and-runtime.md` (local).
