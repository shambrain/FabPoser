# v0.9.0 Independent Read-Only Reviews and Dispositions

Five independent read-only review contexts inspected the v0.9 working tree on
`feat/v0.9.0-production-qualification` before final regression. No reviewer edited files.
All Critical/High findings were fixed and affected suites rerun; Medium findings were fixed
where safe in this qualification pass and otherwise recorded below with honest limits.

## 1. Reconstruction quality / model behavior reviewer

**Critical:** none. **High:** none.

The reviewer independently recomputed the guardrail rows from the immutable
`v081-evaluation-results.json`, confirmed 15 rows / 11 flagged, no destructive class suppression
or model/prompt change, blind package completeness (15 anonymized directories, 530 files,
matching composite/source hashes, no model settings/run ids, blank form, pending status).

**Medium dispositions (not fixed in v0.9; review-only heuristics remain explicitly limited):**

1. Empty-composite contamination parity between TS (`0`) and Python (`1.0`) — no corpus case
   exercises empty foreground; any future change must align both before using that metric as a
   defect signal.
2. Edge-color warning compares RGB at pixels where one side has zero alpha and can conflate
   coverage loss with matte distortion — documented as a review-only heuristic; human/blind
   review remains required, no automatic defect classification.
3. Opaque-source drop warning text says "became transparent" for alpha < 250 and includes
   partial-alpha source pixels — documented caveat in `v090-quality-review.md`; thresholds
   unchanged from v0.8.1.
4. Per-artwork alpha-difference maps are the localization artifact; placeholder maps are
   explicitly non-spatially-aligned for opaque cases — retained as documented artifact limits.

## 2. Native TLS / security reviewer

**Critical:** none. **High:** none.

The reviewer confirmed chain/hostname/expiry/leaf-SHA-256 pinning in the TLS callback, fixed-time
comparison, redirect/proxy/cookie/decompression restrictions, response/build bounds, worker
session TTL/revocation/replay checks, upload atomicity/cleanup.

**Fixed in this pass (Low/Medium hardening):**

- WebView2 bridge origin binding: `OnWebMessageReceived` requires `e.Source` to be the exact
  game origin (`https://fabposer.local` or explicit loopback dev origin); intercepted native
  `save`/`launch-project` requests require a matching `Origin`; navigation/frame navigation uses
  parsed-origin equality; `--url=` is loopback-only and unavailable to normal packaged launch;
  remote debugging requires `--test-diagnostics` in packaged mode and no longer uses
  `--remote-allow-origins=*`.
- Worker startup orphan purge now deletes only directories containing the worker-owned
  `.fabposer-job` marker and matching job-id; new test covers unmarked/mismatched directory
  preservation.
- Model cache metadata mutations serialized by a semaphore; `modelComplete` verification runs
  on a background task with a 2-minute cancellation window; host-side pinned catalog validation
  rejects downloads/completions not matching `model-catalog.json`.
- Chunked project uploads cleaned on navigation, guarded by per-upload gate, stale-upload
  reaper every 30 seconds, and finished/cancelled state checked before offset writes.
- Non-chunked save validates `Content-Length` before touching the destination (previous file
  preservation message now truthful).
- Rotation preparation clears stale prepared pin, requires server `currentPinSha256` to match
  the active endpoint pin, and clears prepared pin on pair/expiry/revoke.
- `/v1/health` omits `Authorization` (pairing token is only sent to `/v1/pair`).
- `nativeTlsFetch` catches `Response` construction errors and stops chunk posting after abort/settle.
- Cancellation threads the abort signal into polling, cancels remote job once with a short
  dedicated timeout, and asset/manifest downloads use size-aware native timeouts.
- POSIX worker TLS private key must be owner-only (mode 0600); Windows ACL validation remains
  an operator/deployment check (documented). Optional unpinned endpoint mode remains an explicit
  UI choice with warning and is not treated as pin-enforced.

## 3. Persistence / filesystem safety reviewer

**Fixed High findings:**

- **H1 writer/parser validation asymmetry:** `buildBinaryProject` now enforces source
  dimensions/byte cap, strict `sanitizeScene` validation (layer/group limits, duplicate/unknown
  layers, provenance/asset refs) before returning; regression tests prove scenes the strict
  parser rejects cannot be saved. Source image >128 MiB/dimensions >8192/32 MP rejected on build.
- **H2 unbounded PNG inflate + dimension mismatch:** `decodePng` validates 8192/32 MP bounds,
  computes expected scanline bytes before inflation, streams with a hard output cap, and rejects
  excess/short data; project open compares decoded source dimensions to manifest dimensions and
  fails explicitly. Deflate-bomb regression test added.

**Fixed Mediums:**

- Strict scene parser rejects malformed layers/groups, invalid/duplicate ids, unknown source
  asset references, missing source layer, missing parent/cycle and dangling layer group refs
  instead of silently dropping them in strict/binary load.
- Real `File.Move` failure test added to native writer harness (destination locked with
  `FileShare.None`); evidence now 12/12 and disk-full fault is labeled input-stream injection.
- Chunked upload lifecycle/lock fixes (above); non-chunked Content-Length fix (above).
- Stress evidence corrected: wall write/read are labeled warm-page-cache cache-affected
  throughput, Node RSS is whole-process including test harness with baseline recorded, and the
  composite comparison is labeled flat `composeScene` from the reopened source decoded with the
  exact PNG decoder (not the WebGL ViewportEngine exact-front path). Added environment metadata.
- Legacy exact boundary is verified in Vitest against the configured constant; the desktop
  440/450 MiB script remains a practical near-limit/beyond-limit probe and is documented as such.
- Real-migration evidence wording narrowed where fields were not compared (`v090-persistence-stress.md`).

**Remaining honest limits:** literal constrained-volume disk-full and electrical power loss in a
disposable VM were not executed; stress process RSS includes harness copies; the 74 MB real
reconstruction artifact lacks a separate v0.9 open-latency/exact-front hash measurement.

## 4. Windows installer / upgrade reviewer

**Fixed High finding:**

- **WebView2 bootstrapper could never run when runtime was missing** because `PrepareToInstall`
  ran before `[Files]` extraction. `MicrosoftEdgeWebview2Setup.exe` is now staged with
  `Flags: dontcopy` and extracted via `ExtractTemporaryFile` inside the missing-runtime branch
  before execution. **Caveat:** actual missing-runtime bootstrapper execution remains untested
  on this host because WebView2 159.0.4402.72 is installed; clean-VM missing-runtime test pending.

**Fixed Mediums:**

- Packaged host accepts `--url=` only for loopback and only outside normal packaged mode;
  remote debugging requires explicit `--test-diagnostics` when packaged; bridge origin checks
  added (also above).
- Associated project failures are now explicit: host reports `launchProjectRequested` plus
  missing/empty/too-large/unreadable error; UI shows an error toast instead of silently opening
  a blank editor.
- Clean association launch no longer flashes/auto-persists onboarding completion: first-run
  dialog is held while a launch project is opening, and implicit association open does not write
  the first-run completion flag.
- Version consistency enforced in `build-installer.mjs`: package.json, csproj, `APP_VERSION`
  and `--version` must match; publish receives `-p:Version`; `--skip-build` rejects stale dist.
- Lifecycle validation strengthened: project path with spaces and `è`, exact quoted association
  command check, full worker/license/docs/web/uninstaller cleanup and ProgID/Capabilities
  removal verified. Host lifecycle rerun **16/16**.
- Installer staging now copies full license texts (`licenses/`), captured See-through
  `LICENSE`/`NOTICE` files, `v06-model-manifest.json`, and an explicit worker/deploy file list;
  all staged installer sources are scanned for weights/secrets/model caches before ISCC.

**Remaining pending:** disposable clean-machine/VM install/upgrade/uninstall, missing-runtime
WebView2 bootstrapper execution, code signing/Authenticode timestamp, interrupted install kill.

## 5. Licensing / provenance / model manager reviewer

**Fixed High findings:**

- **Missing third-party license texts in installer:** added `licenses/` with MIT/Microsoft
  notice texts for onnxruntime-web, three, react, react-dom, scheduler, WebView2 SDK, and .NET
  runtime (`LICENSE` + `ThirdPartyNotices`); staged/shipped under `{app}\licenses` and referenced
  from `THIRD-PARTY-NOTICES.md`.
- **See-through captured LICENSE/NOTICE texts and model manifest not shipped:** captured
  `docs/third-party/see-through/` and `docs/evidence/v06-model-manifest.json` are now staged/shipped
  under `{app}\docs`, matching UI acknowledgement references.

**Fixed Mediums:**

- Depth Anything 3 file URLs pinned to revision `0b6a7f3bf5595f9950b91389e0da3a0de130324c`;
  registry test asserts every downloadable URL contains its revision; host-side
  `model-catalog.json` mirrors and is test-locked to the TypeScript registry; desktop download
  and complete validate against the embedded catalog.
- CLI `fetch-model.mjs` enforces HTTPS host allowlist and redirect revalidation.
- Desktop allowlist no longer includes unused `machinelearning.apple.com`.
- Notices now list all integrated Depth Anything artifacts (DA2 FP16, DA2 quantized, DA3
  community ONNX export with pinned revision, sizes/hashes/licenses) and note the community
  export declares Apache-2.0 at the pinned revision.
- Bootstrapper build evidence records cached-vs-downloaded state, resolved URL when fetched,
  retrieval time note, SHA-256, and Authenticode signer/status; signer must be Microsoft
  Corporation. Current cache entry verified signer `CN=Microsoft Corporation...`.
- Installer scans all staged sources (including worker and docs) for weights/secrets.

**Remaining notes:** untracked user briefs/images remain untouched and excluded from commits;
strict reviewer blinding requires delivering only the ignored `package/` directory and not the
repository/evidence summary.
