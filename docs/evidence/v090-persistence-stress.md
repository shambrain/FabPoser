# v0.9.0 Persistence Stress, Benchmark and Recovery

**Machine-readable:** `v090-persistence-stress.json`, `v090-project-writer-recovery.json`, `v090-persistence-benchmark.json`; historical evidence `v081-binary-container-node.json`, `v081-large-project-desktop-validation.json`, `v081-live-loopback-native-tls.json`, `v081-legacy-json-boundary.json`.

## Benchmark summary

| Project | Layers/assets | Container | Save/write | Open/parse | Process memory | Equality checks |
|---|---|---|---|---|---|---|
| Real UI reconstruction (v0.8.1 loopback job) | 13 scene layers / saved manifest 26,910 B | 74,662,766 B binary v5 (uncompressed assets) | 1,462 ms desktop chunked save | Reopened in desktop (source + 12 derived layers + group) | not separately sampled | layer/source restoration verified; exact-front hash not separately measured for this artifact |
| Historical v4 JSON migration (real anime-girl project) | 15 layers / 34 assets | 392,191,530 B JSON → 294,155,521 B binary (0.75×) | Node binary build 266 ms | Node binary parse 647 ms; desktop load 9,766 ms; desktop native save 294,155,522 B | desktop/WebView2 aggregate peak 5,611.4 MB measured in legacy boundary test | compared scene/source/assets fields were identical in `projectBinary.real.test.ts`; source/scene manifests not fully byte-identical (see claim narrowing below) |
| Deterministic v0.9 stress scene (3694×2320) | 16 scene layers / 38 unique assets | **737,047,368 B** binary v5 | build 635 ms; `writeFileSync` 446 ms (~1,654 MB/s warm cache) | `readFileSync` 312 ms (~2,364 MB/s warm cache); parse 1,014 ms | baseline Node RSS 63.9 MB; peak whole-test-process RSS **3,849.8 MB** | scene-graph digest and flat-composite RGBA SHA-256 identical before/after reopen (reopened source decoded with exact PNG decoder) |

The 737 MB stress scene includes deterministic RGBA/deep/mask/confidence buffers, nested groups,
hidden layer, transforms/opacity, a user-corrected edited layer with raw mask/depth, global mask
and working depth. It is a synthetic realistic-buffer scene, not another AI inference run.
Compression ratio is 1.0 for binary assets (no compression/decompression surface; unknown
compression flags are rejected); binary vs legacy JSON is 0.75× because binary stores raw
content-addressed assets instead of base64 text.

**Measurement honesty:** `writeFileSync`/`readFileSync` timings are warm OS page cache wall
times, not fsync-durable or cold-disk throughput. CPU time was not separately instrumented;
SHA-256 and exact-PNG source decode verification run inside build/parse windows. Peak RSS is
whole Node test-process memory including test-harness input/container/parsed copies, with the
63.9 MB baseline recorded before allocations. The composite equality uses the flat
`composeScene` 2D compositor over the re-decoded source bytes; it is **not** a WebGL
`ViewportEngine` exact-front screenshot comparison.

## Failure injection and adversarial input

- Native writer harness (`v090-project-writer-recovery.json`): **12/12** checks. Stage-callback
  failure injection at temp-create/mid-stream/length-validate/flush/replace; mid-stream read
  failure; truncated stream; real destination `File.Move`/replacement failure while destination
  is held with `FileShare.None`; orphan temp pattern/age guard; child-process termination during
  active save; active-save protection; simulated input-stream `ERROR_DISK_FULL` (`0x80070070`)
  preserving prior destination and restarted-writer atomic recovery. Stage callback failures are
  control-flow seams rather than OS-level flush/move faults; the added locked-destination check
  exercises a real move failure, and disk-full remains input-stream fault injection rather than
  a full destination volume.
- Writer/parser validation symmetry fixed after independent review: `buildBinaryProject` now
  runs strict scene validation, source dimension/byte bounds, layer/group limits and provenance
  verification before producing a container, with tests proving duplicate/over-limit scenes that
  strict reload rejects cannot be written. Strict scene parsing now rejects malformed layers or
  groups, duplicate/invalid IDs, unknown source references, missing source layer, missing
  parent/cycle and dangling layer group references instead of dropping them.
- PNG/source bomb hardening: exact PNG decoder bounds to 8192 px / 32 MP, inflates with a hard
  output cap computed from declared dimensions (rejects excess or truncated data), and project
  open rejects decoded source dimensions that differ from the manifest. Regression tests cover a
  deflate stream that expands far beyond declared 1×1 RGBA dimensions.
- Binary parser negative tests: truncated/trailing data, hash-tampered asset, unsupported/future
  version, bad magic, scene tamper, missing/unknown asset, unreferenced payload, oversized
  manifest/header, corrupted JSON/invalid UTF-8 manifest, duplicate asset IDs, oversized
  per-asset descriptor, path-like asset reference, missing declared payload and unsupported
  compression/flag metadata. All reject with typed `ProjectFormatError` codes before unsafe
  allocation/path resolution.
- Legacy JSON boundary remains **448 MiB** with V8 string headroom; real 392 MB opens in
  WebView2, valid 440 MiB opens, 450 MiB rejects before decode (`v081-legacy-json-boundary.json`).
  The exact configured boundary (448 MiB accepted by size gate, +1024 B rejected) is asserted in
  `src/state/projectBinary.test.ts` against `PROJECT_LEGACY_JSON_MAX_BYTES`; the desktop
  440/450 MiB script is a practical near-limit/over-limit probe.

## Not performed / honest limits

- **Literal constrained-volume disk-full** was not executed: this session runs as a standard user without a disposable VHD/VM/filesystem-quota tool. Disk-full is simulated at the native writer boundary via `ERROR_DISK_FULL`; actual volume exhaustion remains pending.
- **Electrical power loss** was not tested in a disposable VM; process-kill/write-fault recovery is the available evidence and is not described as electrical power-loss validation.
- 74 MB real reconstruction did not get a separate v0.9 open-latency or exact-front SHA measurement; desktop reopen and layer restoration were verified in the v0.8.1 loopback run.
- The legacy 440/450 MiB desktop memory sampler sums matching WebView2 processes on the host, not a PID-scoped tree; the v0.8.1 over-limit peak value of 0 reflects a missed sample window and is not a zero-working-set claim.
