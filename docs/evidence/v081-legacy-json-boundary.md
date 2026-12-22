# v0.8.1 Legacy JSON Boundary Audit (Desktop WebView2)

**Date:** 2026-12-21  
**Evidence:** `v081-legacy-json-boundary.json` — **6/6 checks passed**  
**Configured legacy JSON limit:** `PROJECT_LEGACY_JSON_MAX_BYTES = 448 MiB` (`469,762,048` bytes), reduced from 512 MiB. Binary `.fabposer` remains the default save format; legacy JSON import is a bounded compatibility path.

## Why the cap changed

- The v0.8 cap of 512 MiB (`536,870,912` bytes) equals/exceeds V8's 64-bit maximum string length (`536,870,888` chars), leaving no headroom for `blob.text()` and JSON parsing.
- 448 MiB leaves **67,108,840 bytes (~64 MiB)** below V8's max string length and **77,570,518 bytes (~74 MiB)** above the real existing 392,191,530-byte v4 project.
- No increase was made for larger theoretical files.

## Observed WebView2/string measurements

| Case | File bytes | Result | Elapsed | Desktop+WebView2 working-set baseline / peak |
|---|---:|---|---:|---:|
| Real v0.7 legacy v4 project (`real-reconstruction-saved.fposer`) | 392,191,530 | Opens, source/mask/scene/depth hashes verified | 9,461 ms | 1,214.0 MB / **5,611.4 MB** |
| Valid near-limit legacy JSON (real project + JSON whitespace padding to 440 MiB) | 461,373,440 | Opens; hashes verified | 9,895 ms | ~1,2xx MB / **5,441.2 MB** |
| Over-limit JSON file (450 MiB, > 448 MiB limit) | 471,859,200 | Rejected before text decode: "Legacy JSON project exceeds the supported size limit." | 356 ms | sampler missed sub-second peak (baseline only) |

Peak is the sum of working set of `FabPoser.Desktop.exe` plus `msedgewebview2.exe` processes sampled every 500 ms; it is an upper-bound aggregate including WebView2 browser/renderer/GPU processes, not a precise V8 heap measurement. The 392 MB and 440 MiB cases both parse and reopen in the actual desktop WebView2 host, demonstrating that 448 MiB retains the real project with meaningful string headroom; file weights stay outside Git and generated boundary files remain in ignored test output.

## Notes

- The valid near-limit test uses the real legacy JSON followed by trailing JSON whitespace to reach 440 MiB without changing project semantics; it exercises the actual `blob.text()` + JSON parse path.
- The over-limit case verifies the size gate rejects before text decoding; the app remains on the empty state.
- Binary container saves are always used for new saves; migration from legacy JSON occurs only when the user explicitly saves.
