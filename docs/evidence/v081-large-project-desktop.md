# v0.8.1 Large-Scale Persistence Through the Real Desktop Application

**Date:** 2026-12-21  
**Machine-readable evidence:** `v081-large-project-desktop-validation.json` (10/10 checks), `v081-binary-container-node.json`.  
**Reproducible fixture:** `src/state/projectBinary.real.test.ts` stress test (ignored local fixture under `tests/e2e-output/binary-verify/`).

## Scene and fixture

- Source: real CC0 `Red_suit_anime_girl.png`, 3203×2212, SHA-256 `0a0264ce…`; real normalized 15-layer See-through package (`red-suit-512-s30`) decoded at full source resolution.
- Hierarchy: source + 15 derived semantic layers; nested groups `seethrough-root`, `seethrough-hair-group` (opacity 0.92), `seethrough-face-group` (opacity 0.88); varied transforms, one hidden layer (`nose`), opacity, See-through provenance metadata, and edited history assets on `face` (raw/edited alpha and depth, immutable original image, `userCorrected`, edit revision 3).
- Realistic buffers: full-resolution RGBA layers, per-layer depth buffers, composite global depth map, source PNG bytes; not artificially compressed or generated flat noise.
- Fixture binary: **561,119,721 bytes** (`FPOSBIN1`, 35 assets, manifest 22,646 B; SHA-256 `698c1a2a…`).

## Defect found and fixed by this acceptance test

Attempting a single WebView2 XHR POST of the 561 MB Blob closed the WebView2 renderer while sending (page closed after OPTIONS; desktop process stayed alive); 294 MB single-request saves had worked. **Fix:** `saveLocalBlob` now uses a bounded chunked protocol above 64 MiB (32 MiB chunks) to the intercepted save endpoint; native host keeps a `FileShare.None` temp file across chunks, validates offsets/declared sizes, flushes to disk and atomically moves only on the final chunk; failure/cancel/window-close removes temp state. This preserves native streaming and avoids multi-hundred-MB renderer request buffering. Re-verified existing 294 MB native save in regression.

## Desktop workflow observed

1. Built `FabPoser.Desktop.exe`/WebView2 opens the 561 MB binary fixture (load **4,689 ms**; 15 derived layers + 3 groups; edited face history hashes and `USER-CORRECTED` visible).
2. Exact-front PNG exported at native 3203×2212 (28,344,584 bytes; SHA-256 `be14001b…`).
3. Native chunked streaming save writes **568,205,291 bytes** in **7,700 ms** (app legitimately adds its derived source-alpha mask asset and updated selection state; manifest 23,036 B, 36 assets, 16 scene layers, 3 groups).
4. Desktop process is terminated and relaunched; saved binary reopens in **4,891 ms** with restored source, 15 derived layers and nested groups.
5. Exact-front PNG exported after reopen is **byte-for-byte identical** (same SHA-256 `be14001b…`).
6. Node-side container verification: header `FPOSBIN1` v1, exact file length, all 36 asset SHA-256 hashes match, no base64 in manifest, saved scene hierarchy/transforms/visibility/opacity/provenance matches original fixture (`isDeepStrictEqual`), and every fixture layer buffer/alpha/depth/raw/edited history asset hash matches metadata.
7. Measured desktop+WebView2 working-set peak (PowerShell process sum): **3,995.5 MB** during open/export/save phase; **2,640.3 MB** during reopen phase. This includes all msedgewebview2 processes and is an upper-bound aggregate, not a precise per-process heap measurement.

## Limitations

- The fixture contains a derived global depth map; it does not contain an undo stack because history is runtime-only by design (not serialized in projects). Edited raw/derived assets, revisions and `userCorrected` state are serialized and verified.
- Exact-front for a reconstructed scene is compared before/after save/reopen; it is not compared to the unmodified original artwork because the scene intentionally contains AI-inferred layers above the immutable source.
- No compression/lazy paging exists; container size is raw content plus compact manifest.
