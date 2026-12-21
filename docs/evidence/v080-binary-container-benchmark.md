# v0.8.0 Binary Project Container - Measurements and Integrity Evidence

**Date:** 2026-12-21
**Format:** `FPOSBIN1` container v1, manifest schema v5 (ADR-0003)
**Machine-readable results:** `docs/evidence/v080-binary-container-benchmark.json`

## Real-data migration and stress results (observed)

| Case | Input | Output container | Manifest | Assets | Build/parse time | Notes |
|---|---|---:|---:|---:|---|---|
| Real v0.7 migration | 392,191,530 B JSON v4 (anime-girl 14-layer project, source+depth+15 layers incl. source) | **294,155,521 B** `.fabposer` (`e6b38957…`) | 31,237 B | 34 | JSON parse 6,709 ms; binary build 220 ms; binary parse 574 ms | Scene buffers/hashes, transforms, provenance, groups, edited alpha/depth, selection and prefs identical; no `Base64`/`base64` in manifest |
| 3203×2212 stress scene | Real CC0 red-suit 15 layers (full-resolution decoded RGBA PNGs + depth buffers + source) | **532,769,483 B** `.fabposer` (`1abcd8ea…`) | 12,408 B | 31 | binary build 365 ms; binary parse 505 ms; Node peak RSS ~2.80 GB | Equivalent v0.7 JSON was estimated at 772,800,512 B (737 MiB) and exceeded browser single-string limits; binary save/reopen succeeds and all layer buffers/hashes match |

Note: Node build/parse timings measure in-memory container assembly/hash/validation, not disk write/read; the desktop native save measurement below includes disk. Node RSS includes decoded scene buffers and test harness.

## Desktop WebView2 native streaming save (observed)

- Real 392 MB v4 project opened in `FabPoser.Desktop.exe`/WebView2 in **11,055 ms** (final review run; 9.3?10.5 s prior runs), edited/undo (`5 → 7 → 5`), then saved via the new intercepted streaming endpoint (`https://fabposer-native.local/__fabposer/save`, CORS preflight + POST body stream) with no base64/giant JSON message.
- Native save wrote **294,155,522 B** in **4,593 ms** (final review run; 3.9?4.4 s prior runs) (header `FPOSBIN1`, schema 5, 34 assets, 15 scene layers, no base64 manifest fields) atomically through a sibling temp file + flush + `File.Move`. The desktop real-package validation passed **9/9** (`v061-real-desktop-validation.json`).
- Browser E2E 163/163 verifies binary download, reopen, legacy v4 fixture open, tampered binary asset rejection, future container rejection, and exact-front/ORA/export integrity.

## Corruption / failure / dedupe tests

- **Deduplication:** unit tests confirm identical content (e.g., mask and rawMask) stores one asset; repeated saves produce identical sorted asset tables/descriptors.
- **Corruption:** truncated archive, trailing bytes, altered asset byte, unsupported container version, bad magic, tampered scene metadata, referenced-but-missing asset and unreferenced asset payload are rejected with `INVALID_ASSET`/`HASH_MISMATCH`/`UNSUPPORTED_VERSION`/`INVALID_MANIFEST` (`src/state/projectBinary.test.ts`, 4 tests).
- **Atomic writer:** C# test harness injects a mid-stream `IOException`; the previous valid destination bytes remain unchanged and the sibling temp file is removed; successful write replaces destination only after full flush (`v080-native-tls-validation.json`).
- **Limits:** manifest <= 4 MiB, JSON depth <= 32, assets <= 512, per-asset <= 128 MiB, total assets <= 1 GiB, source <= 8192 px / 32 MP, exact file size match; no compression expansion surface. Legacy JSON v1-v4 inputs are bounded to 512 MiB before text decode (covers the real 392 MB v4 project).
- **Not exercised:** literal OS disk-full volume, hard process kill during native save, and cancellation of an in-flight native project save in the UI (the UI has a Cancel button/AbortController and native handler cancellation cleanup path, but only stream failure/corruption are automated). These remain explicit follow-ups.

## Remaining limitations

- Assets remain uncompressed raw buffers (no ZIP/deflate), so container size ≈ raw asset bytes; decoded scene buffers still consume memory bounded by the 768 MiB payload cap.
- Native open currently uses the browser/WebView file input + bounded per-asset `Blob.slice` reads; native SaveFileDialog streaming save is implemented. Legacy JSON `.fposer` remains readable; new saves use `.fabposer`.
