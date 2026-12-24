# ADR 0006: Polyglot language strategy for Motion Map and animation compute

**Status:** Accepted for implementation boundaries; Lobster and Goose adoption remains experimental and benchmark-gated.  
**Date:** 2026-12-24  
**Related:** ADR 0001 (polyglot desktop/render architecture), ADR 0005 (Motion Map), `docs/directives/FABPOSER-v0.11.0-MOTION-MAP-MASTER-DIRECTIVE.md`.

## Context

FabPoser already has a functioning polyglot architecture:
- React 19 + strict TypeScript owns the editor, Animation Lab, scene/project state, Motion Map interactions and browser tests.
- Three.js and existing GPU shaders own interactive rendering.
- .NET 10 WPF + WebView2 owns the Windows desktop host, file dialogs, secure local file operations, model cache, native TLS, process lifecycle and recovery.
- An isolated Python 3.12 worker hosts the See-through reconstruction pipeline and its ML dependencies.
- ONNX Runtime Web owns the existing browser-side depth inference path.
- GLSL (and WebGPU/WGSL only where a validated renderer path uses it) owns GPU shader programs.

The project must not add languages merely because they are interesting. The new Motion Map work introduces deterministic 2D kinematics, pose evaluation, deformation, procedural motion, image kernels and increasingly sophisticated optional AI. Different tasks may benefit from different languages, but every runtime adds packaging, IPC, debugging, security, versioning and maintenance costs.

Two candidate languages deserve controlled investigation:

- **Lobster**: statically typed, Python-like, compile-time memory/lifetime analysis, vector/math and game/graphics-oriented facilities. It supports desktop JIT execution and AOT compilation to C++. Its implementation documentation describes it as a standalone language first, with C++ libraries as the preferred way to extend it, rather than a conventional host-driven plugin language.
- **Goose**: memory-safe systems language with no conventional heap allocator or garbage collector; dynamic values live on compiler-managed data stacks. It compiles to C and calls C through `extern fn`; its thread model uses separate worker programs and typed queues rather than shared mutable memory. Its benchmark suite includes image kernels and scene-graph workloads, but upstream aggregate results are not FabPoser performance evidence.

Official references:
- Lobster home/docs: https://www.strlen.com/lobster/ and https://aardappel.github.io/lobster/README_FIRST.html
- Lobster integration/build model: https://aardappel.github.io/lobster/implementation.html
- Lobster source: https://github.com/aardappel/lobster
- Goose source/docs: https://github.com/aardappel/goose
- Goose command line: https://github.com/aardappel/goose/blob/master/docs/command_line.md
- Goose benchmarks and methodology: https://github.com/aardappel/goose/tree/master/bench

## Decision

### 1. Production language ownership

| Concern | Production owner | Rule |
|---|---|---|
| Artist UI, Motion Map handles, Motion Board, Beat Strip, Frame Deck, accessibility and editor state | React + strict TypeScript | Keep the existing application-native implementation. No new runtime for UI. |
| Canonical project contracts, Motion Profile schema, validation, orchestration, deterministic evaluator and export coordination | TypeScript initially | Keep one canonical model and evaluator. Extract hot paths only after profiling. |
| Interactive viewport, mesh rendering, texture composition and GPU rendering | Three.js + existing shaders | Keep the current renderer. Use GLSL for the existing WebGL path; add WGSL only for a measured WebGPU path. Do not replace it with Lobster or Goose graphics engines. |
| Windows host, file dialogs, secure storage, model cache, native TLS, process supervision and desktop IPC | C#/.NET 10 | Keep existing WPF/WebView2 host and its security boundaries. |
| ML inference and research adapters, segmentation, pose estimation, VLM and generation models | Python in isolated workers, or ONNX Runtime in existing browser worker where supported | Keep model dependencies outside the UI and host processes. Do not rewrite Python ML ecosystems in a systems language. |
| Native codecs or measured CPU hot paths | C++ only when profiling and existing library availability justify it | Use Visual Studio/MSVC and documented build integration. Keep the API small and stable. |
| Optional cross-platform native helper | Rust only where a specific capability requires it | Rust is not a mandatory rewrite target. Do not create duplicate native shells. |

### 2. Lobster: candidate for motion mathematics and procedural animation

Prototype Lobster first for:
- Two-bone and multi-segment kinematics as an independent reference implementation.
- Pose interpolation, retargeting and coordinate transforms.
- Motion path fitting and deterministic curve evaluation.
- Procedural action recipes (idle, bounce, wave, walk-cycle timing and follow-through).
- Spring-like secondary motion that is deterministic and seekable.
- Mesh/spline deformation math that operates on bounded arrays.
- Offline batch evaluation of many candidate poses or clips.

Do not use Lobster as:
- The main FabPoser application or a replacement for TypeScript/C#.
- The canonical project/persistence owner.
- A required user scripting language.
- A replacement for Three.js or the current shader renderer.
- A direct UI plugin before a supported, maintainable host integration is proven.

Integration caveat: Lobster is documented as standalone-first. Its AOT path generates a program containing `main()`, not a documented stable drop-in DLL ABI. Its documented extension model adds C++ builtins to the Lobster implementation. Therefore, the first experiment must be a self-contained CLI/long-lived worker or a narrowly linked C++ prototype; do not assume it can be loaded as a normal plugin. Measure startup and IPC overhead before considering per-frame calls.

### 3. Goose: candidate for memory-bounded native kernels

Prototype Goose for:
- Mask dilation/erosion/threshold/feather kernels.
- Grayscale, alpha and depth buffer conversion.
- Local image filtering and compositing kernels.
- Connected-component / region passes where a safe bounded representation is practical.
- Bounded hole-fill and reconstruction data passes.
- Large flat-array transforms and batch processing.
- Compact scene/cache data processing only if benchmarks show an advantage.

Do not use Goose as:
- The user-facing editor, renderer or AI inference runtime.
- The sole authoritative project format.
- A wholesale replacement for TypeScript, C# or Python.
- A default animation evaluator before measured benefits are demonstrated.

Integration caveat: Goose's no-heap/data-stack model and separate-program thread model are deliberate constraints. Its C output and `extern fn` interoperability are useful, but a conventional stable C# plugin ABI is not assumed. Start with a standalone native worker and a versioned binary protocol; investigate DLL/static-library integration only as a separate compiler/API experiment. Avoid JSON/Base64 for full-resolution image buffers.

### 4. Do not introduce both languages into production by default

Lobster and Goose solve overlapping but different problems. Build independent prototypes and compare both against the existing TypeScript implementation on the same deterministic input/output corpus. Choose zero, one or both only if their different roles each produce measurable net benefit that exceeds runtime and maintenance costs.

Initial hypothesis:
- Lobster is the better first candidate for motion math, procedural animation and geometry/pose algorithms.
- Goose is the better first candidate for bounded, high-throughput pixel and buffer kernels.
- Neither is approved as a production dependency at this ADR's acceptance.

## Benchmark and integration gate

Create a research-only benchmark harness before application integration. It must use identical fixtures, algorithms, output semantics and build modes.

### Required workloads

1. Two-bone IK and constrained target solve.
2. Hierarchical transforms and pose evaluation at 24/30/60 fps.
3. Motion path interpolation and curve evaluation.
4. Deterministic spring/follow-through evaluated by arbitrary timestamp (seekability).
5. Mask morphology and feathering.
6. Connected components on 1K/2K/4K masks.
7. RGBA/alpha/depth conversion and compositing.
8. Bounded background-hole repair / region passes.
9. End-to-end request → process/IPC → compute → validated result latency.

### Inputs and correctness

- Images: representative 1K, 2K, 4K and 8K buffers where resource bounds permit.
- Scenes: 10, 50, 100, 500 and 2,000 semantic handles/nodes, with representative tracks.
- Record reference outputs and tolerances before optimization.
- For deterministic integer operations require exact output equality.
- For float math define documented tolerances and compare across compilers.
- Include pathological bounds, empty buffers, single-pixel images, maximum sizes, disconnected regions, NaN/infinity inputs, cancellation, worker crash and stale response cases.
- The existing TypeScript implementation is the baseline, not a deliberately unoptimized strawman. Optimize the baseline fairly where appropriate.

### Measurements

Record separately:
- Cold worker startup.
- Warm compute latency.
- End-to-end latency including IPC and data movement.
- Throughput / frames per second.
- CPU utilization and peak resident/committed memory.
- Peak GPU/VRAM only for GPU paths.
- Buffer-copy counts/bytes.
- Binary size and additional installation footprint.
- Build reproducibility and compiler/runtime pin.
- Debuggability, test coverage, crash isolation and maintenance complexity.

Run on the actual Windows 10 / Ryzen 5 7600X / RX 6700 XT 12 GB host and CPU fallback. Do not assume CUDA or NVIDIA. Record whether a result is local measured evidence, upstream benchmark, or analytical estimate. Never copy Goose or Lobster upstream speedup claims into FabPoser marketing.

### Promotion rule

A candidate may become a production dependency only when:
- It produces identical or tolerance-approved outputs.
- The end-to-end workflow has a material, repeatable benefit on FabPoser hardware.
- IPC/startup/copy costs do not erase the compute gain.
- Windows packaging, crash handling, cancellation and update strategy are proven.
- License and notices are recorded.
- Independent code/security review passes.
- The existing TypeScript/manual fallback remains available.
- CI builds the worker reproducibly and tests both worker and fallback.
- There is a documented owner and a real maintenance reason.

If a language is not clearly better, keep the implementation in the existing stack.

## IPC contract if a prototype is promoted

- Use a long-lived worker, not process startup on every mouse move or frame.
- Version every request/response envelope.
- Use binary payloads for image/mask/depth buffers; use bounded metadata only for JSON.
- Include request ID, operation, dimensions, stride, pixel format, color/alpha convention, input SHA-256, cancellation token and output metadata.
- Validate all sizes and multiplication overflow before allocation.
- Enforce timeouts, cancellation, worker restart, stale-result rejection and backpressure.
- Never accept arbitrary shell commands or executable paths from project data.
- The .NET host supervises the process and validates files/paths; TypeScript orchestrates requests and UI state.
- Use named pipes or another measured local IPC transport; do not expose a network service.
- Do not rely on shared raw pointers across process boundaries. Evaluate memory-mapped buffers only after a measured need and with strict lifetime/ACL rules.

## Required deliverables

1. `docs/research/v011-language-runtime-evaluation.md` — exact source revisions, compiler versions, runtime integration findings, licenses, workload design, baseline measurements and caveats.
2. `tools/language-spikes/lobster/` — small self-contained prototype with build/run instructions and golden output fixtures.
3. `tools/language-spikes/goose/` — small self-contained prototype with build/run instructions and golden output fixtures.
4. `scripts/benchmark-language-spikes.mjs` or a justified language-native harness — repeatable comparison and machine-readable JSON results.
5. An ADR amendment or new ADR before any production integration.
6. No production dependencies, model downloads or release payload changes during the research-only spike.

Do not implement both prototypes before inspecting their exact compiler versions, build behavior and integration constraints. Start with the workload that is the current bottleneck. If no meaningful bottleneck is measured, keep the spikes isolated.

## Consequences

- FabPoser remains maintainable and uses the languages already proven in its application.
- Lobster can be investigated for procedural motion and mathematical solver kernels without making users learn Lobster.
- Goose can be investigated for memory-bound image kernels without destabilizing the renderer or project format.
- The application gains no new runtime burden unless evidence supports it.
- The architecture remains polyglot by evidence, not by enthusiasm.
