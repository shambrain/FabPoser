# ADR-0003: Binary `.fabposer` project container (schema v5)

**Status:** Accepted and implemented (2026-12-21)

## Context

Schema v4 projects store source, depth, masks and per-layer RGBA/depth buffers as
base64 strings inside one JSON document. Real full-resolution See-through scenes
reached 392 MB of JSON for 14 layers at 1570x2400 and ~737 MB estimated for 15
layers at 3203x2212, approaching Chromium/V8's single-string limit. A defensive
480 MiB character cap was not a scalable architecture. The desktop host also
previously received save bytes through a base64 WebView2 message (256 MiB cap).

## Decision

Use a versioned custom framed binary container with extension `.fabposer`:

```
bytes 0..7   magic "FPOSBIN1"
bytes 8..11  uint32 LE container version (1)
bytes 12..15 uint32 LE flags (0)
bytes 16..23 uint64 LE manifest UTF-8 byte length (<= 4 MiB)
bytes 24..   compact JSON manifest (schema v5, no base64 buffers)
then         raw binary assets concatenated in manifest order
```

The manifest contains a compact `assets: [{sha256, bytes}]` table and references
assets by SHA-256 (`source.asset`, `depth.dataAsset`, `editing.maskAsset`,
per-layer `*Asset` fields). Assets are content-addressed, deduplicated and sorted
by SHA-256 for deterministic ordering; offsets are derived deterministically
from the manifest length and descriptor sizes, and the file size must match
exactly. No compression is used, so there is no decompression-expansion bomb.

### Options considered

| Option | Assessment |
|---|---|
| ZIP64 | Established, compressible, tooling; but requires ZIP writer/reader on both TS and C# or a native-only boundary, streaming random access adds complexity, and compression expansion needs explicit bounds. Not needed for already-large uncompressed pixel buffers. |
| Custom framed container (chosen) | Small deterministic implementation in TS + C#, random access by asset slice, exact length/hash validation, no dependency, no expansion risk, straightforward streaming through WebView2. |
| Keep JSON with higher cap | Rejected: hits V8 single-string limit and requires giant strings/messages. |
| Sidecar folder | Rejected: breaks single-file project portability/safe replacement. |

### WebView2/native boundary

The desktop host intercepts `https://fabposer-native.local/__fabposer/save*`
through `CoreWebView2.WebResourceRequested`. JavaScript POSTs the container Blob
(XHR, progress + cancel) as a request stream; C# reads it as `Request.Content`
and streams to a sibling temp file, flushes to disk, then `File.Move(...,
overwrite: true)`. No base64/giant JSON message is used for project bytes. A
separate unmapped hostname is used because the virtual-host file mapping handles
requests for `fabposer.local` before `WebResourceRequested` fires. CORS preflight
is answered by the native handler. Browser fallback downloads a Blob directly.

### Bounds and validation

- Manifest <= 4 MiB; JSON nesting depth <= 32; asset count <= 512; each asset
  <= 128 MiB; total assets <= 1 GiB; source <= 8192 px / 32 MP.
- Every asset length and SHA-256 is verified before use; scene metadata hash,
  source hash/dimensions, depth/mask hashes, See-through provenance pins and
  per-layer assetRefs hashes are verified; unknown/newer container or manifest
  versions are rejected; truncated/trailing data is rejected.
- Existing JSON schema v1-v4 projects still open through `parseProject`; saving
  writes binary schema v5 only after explicit user save (no silent rewrite on
  open). Legacy `.fposer`/`.fabposer` JSON files remain accepted.

## Consequences

- A real 392 MB v4 project migrates to a 294 MB binary container and reopens with
  identical scene/edit state; a 3203x2212 15-layer stress scene serializes to
  ~533 MB instead of ~737 MB JSON, with no single-string limitation.
- Native streaming save of the migrated real project (294 MB) completes in ~4.4 s
  on the test host; in-memory binary build/parse is much faster than JSON base64.
- Memory is still proportional to decoded scene buffers (bounded by the 768 MiB
  scene payload cap); the container does not eliminate that product memory, only
  the JSON/base64 string and IPC limits. Compression and lazy asset paging remain
  future options.

## v0.8.1 update: chunked WebView2 streaming save and bounded legacy JSON cap

- A 3203x2212 15-layer real fixture (~561 MB binary) exposed that a single WebView2 XHR POST above
  ~512 MB closed the renderer while streaming the request body. The desktop save path therefore uses
  a bounded chunked protocol above 64 MiB (32 MiB chunks) on the same intercepted endpoint: the
  native host keeps one `FileShare.None` temp file open across chunks, validates offset/declared
  size/Content-Length, flushes and atomically moves only on the final chunk, and removes temp state
  on cancel/failure/window close. Smaller saves retain the single-request streaming path. Verified
  through the real desktop app with save, process termination, relaunch, reopen and byte-identical
  exact-front PNG export (`docs/evidence/v081-large-project-desktop.md`).
- `PROJECT_LEGACY_JSON_MAX_BYTES` was reduced from 512 MiB to **448 MiB**. 512 MiB (536,870,912
  bytes) equals/exceeds V8's maximum string length on 64-bit (536,870,888 chars), leaving no headroom
  for `blob.text()`; 448 MiB keeps 64 MiB string headroom and 74 MiB over the real 392 MB v4 project.
  See `docs/evidence/v081-legacy-json-boundary.md`.
- `ProjectFileWriter.CleanupOrphanedTemps` removes only strict crashed-writer temp names while
  skipping locked active saves; permanent failure/crash tests are in
  `docs/evidence/v081-project-writer-recovery.md`.
