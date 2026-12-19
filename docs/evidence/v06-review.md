# v0.6.0 Independent Review & Disposition

**Date:** 2026-12-20
**Scope:** uncommitted v0.6.0 See-through foundation on `feat/v0.6.0-see-through` (base `main` `8b8272e`)
**Reviewers:** two independent read-only subagent contexts:
1. Code/security/correctness review (`oracle` context) covering worker/private-compute security,
   normalized importer, derived rendering/ORA/persistence, UI and test gaps.
2. Licensing/provenance/honesty audit (`explorer` context) covering pins/licenses, evidence
   completeness, documented claims vs implemented UI, and commit hygiene.

Both reviews were completed (separate contexts, not cancelled) before release. Neither reviewer
reported false claims of real See-through inference; both confirmed real inference and artwork
evaluation are blocked/not performed.

---

## 1. Code/security/correctness review (0 Critical, 1 High, 11 Medium, 12 Low)

### Verified positives
- Pinned TS/Python/manifest revisions and safetensors hashes matched.
- No-shell argv, offline env allowlist, path confinement, existing-directory refusal, staging
  validation/cleanup and pre-mutation importer validation present.
- Worker 8/8 tests and Vitest 23 files / 178 tests passed at review time (before review fixes).
- Docs/evidence correctly state real inference/artwork evaluation/PSD execution are blocked or
  unexecuted.

### Disposition

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| H1 | High | Camera/WebGL texture cache keyed only on immutable source SHA-256, so derived AI layers did not refresh in the main viewport | **Fixed.** `ViewportEngine.setSource(source, sceneRevisionKey)` keys on SHA-256 + edit revision; `Viewport` passes editRevision. E2E now verifies camera WebGL pixels change when the reconstruction group is hidden and restore when shown (diff 18.407 -> restored 0.000). |
| M1 | Medium | Exact-Front overlay showed raw source bytes while front export used current scene composite | **Fixed.** Overlay now uses the same current scene composite buffer (source bytes only when scene untouched); `Exact Front` chip/title updated. E2E verifies overlay blob SHA-256 equals exported `_front_exact.png` SHA-256. |
| M2 | Medium | Worker accepted `backend: private-compute` but executed locally and labeled manifest private-compute | **Fixed.** `run_job` rejects private-compute with `unsupported-backend`; Python test added. Docs/UI state live remote transport is not implemented/paired. |
| M3 | Medium | Weight checks pinned only safetensors; configs/tokenizers/local snapshots unverified; upstream check ignored untracked files | **Fixed.** Added `worker/seethrough/model_pins.json` pinning every file in all four required HF snapshots (weights + configs + tokenizers + model_index/scheduler + LICENSE/NOTICE/README/.gitattributes) with byte size/SHA-256; preflight verifies all, rejects missing/unexpected files; checkout check uses `--untracked-files=all`, rejects dirty/untracked/submodule state, and sets per-job `PYTHONPYCACHEPREFIX`. Tests added. |
| M4 | Medium | UI/package decode could buffer large directories/layers before limits | **Fixed.** UI validates names, counts and compressed sizes (2 MB JSON, 32 MB/asset, 128 MB total) before reading Files; importer estimates/enforces a 256 MB decoded RGBA+depth+mask+composite budget before PNG allocation. Package/UI prechecks tested; decoded-budget helper test added. |
| M5 | Medium | Private transport only checked declared Content-Length after `response.text()`; body-read abort bypassed mapping | **Fixed.** Added streaming reader with running hard cap (2 MB default, 8 MB hard maximum), body cancellation on reject, fetch/body-read abort/TLS mappings, upload cap and runtime method validation. Tests added. |
| M6 | Medium | Publish TOCTOU/cleanup could delete a concurrently-created target; cross-volume `shutil.move` not atomic | **Fixed.** Publishes by copying validated staging to a unique sibling directory on the target filesystem and `os.rename` with no-replace semantics; failure cleanup removes only job-owned staging and never an existing target. Docs wording corrected. Existing tests re-run. |
| M7 | Medium | Schema version 4 reused for new fields; old v0.5.3 reader reports HASH_MISMATCH; app/package version still 0.5.3 | **Partially accepted / documented.** v0.6 task explicitly requires preserving `.fposer` schema v4, so schema remains 4; `APP_VERSION` and package/lock version bumped to 0.6.0. Explicit compatibility caveat documented in README/Product/Integration/State/review: older v0.5.3 cannot verify derived fields and must upgrade to v0.6.0+. No silent corruption. |
| M8 | Medium | Strict load allowed derived pixels/depth/seeThrough metadata on immutable source layer | **Fixed.** Strict sanitize rejects; non-strict drops; compositor and ORA always use source RGBA (and no layerDepth) for `kind/id === source`. Tests added for sanitize, compositor and ORA. |
| M9 | Medium | `endpointId` allowed arbitrary/control chars used as HTTP header value | **Fixed.** Endpoint ID constrained to `[A-Za-z0-9._-]{1,120}`, host label control-free, confirmation host/id formatted/whitelisted in TS and Python; tests added. |
| M10 | Medium | UI consent/validation not bound to endpoint fields; stale checked state after edits | **Fixed.** Editing any endpoint/token/pin field resets consent snapshot and validation; validate requires consent snapshot for current fields; transfer summary and Clear/unpair session action added. E2E verifies reset/unpair. |
| M11 | Medium | Single derived scene history command could exceed history byte bound | **Fixed.** Scene snapshots are shared immutable refs instead of duplicated clones; strict per-layer payload cap (256 MB) makes worst single command fit inside raised 544 MB history budget; constant relation + shared-ref undo/redo tested. |
| L1 | Low | Certificate pin boolean could be spoofed by caller | **Fixed.** Replaced by required injected `nativeCertificatePinVerifier` function; false/throw rejects; tests updated. |
| L2 | Low | Python confirmation copied wholesale; formats weak | **Fixed.** Whitelisted fields, boolean/type checks, host/id format validation; tests added. |
| L3 | Low | Python accepted bool as int; TS coerced numeric strings; maxLayers not honored | **Fixed.** Strict type checks both sides; requested `maxLayers` enforced by normalizers; tests added. |
| L4 | Low | Cancel/timeout killed only direct child | **Fixed.** POSIX process-group termination and Windows `taskkill /T /F` tree termination; cancellation tests pass. |
| L5 | Low | Raw invalid jobId echoed; failure events always labeled preflight | **Fixed.** Safe/invalid jobId placeholder; active stage tracked and reported on failure/cancel. |
| L6 | Low | Result stats unsanitized; no manifest-hash helper; transport trusted method at runtime | **Fixed.** Stats whitelisted/sanitized, `verifySeeThroughManifestHash` helper added, runtime method allowlist enforced; tests added. |
| L7 | Low | Strict project metadata didn't enforce source hash/pinned upstream/model revisions | **Fixed.** Project load verifies `seeThrough.sourceSha256 === source sha`, pinned upstream repo/revision and pinned model revisions for quantization; metadata shape/hash validation tightened; tests added. |
| L8 | Low | Reloaded `reconstruct` editor mode dropped | **Fixed.** Reducer preserves `reconstruct`; test added. |
| L9 | Low | Static preflight could mislead on a compatible host; start button unhandled | **Fixed (honest scope).** UI explicitly labels it a static recorded-host snapshot with live probing/launch not wired; docs updated. Native host process launch remains a documented gap. |
| L10 | Low | Undo import blindly dispatched UNDO | **Fixed.** Undo button verifies the import is the latest history command/tag before dispatching; otherwise directs user to Layers history. Panel-local review state is still lost on mode switch (documented UX limitation). |
| L11 | Low | License acknowledgment did not gate package import | **Fixed.** Package import button/input handler require terms acknowledgment; E2E verifies locked/enabled transitions. |
| L12 | Low | Unexecuted PSD parser assumptions/bounds | **Accepted with explicit caveat.** PSD branch remains unexecuted on blocked host; added 4 MB JSON cap; bounds stay strict and documented for validation on a compatible host. |

---

## 2. Licensing/provenance/honesty audit (0 Critical, 4 High, 6 Medium, 5 Low)

### Verified positives
- All five HF model pins and ten captured model LICENSE/NOTICE files matched live pinned raw
  files byte-for-byte; no weights bundled; issue #43 summary matched upstream.
- Upstream paths/REPO_MAP/PSD contract verified; worker tests, unit counts, E2E/desktop/ORA
  evidence internally consistent; real inference/artwork evaluation consistently shown blocked.
- No private artwork/weights found among commit candidates.

### Disposition

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| H1 | High | Missing `v06-review.md` cited as complete | **Fixed.** This file created after both completed reviews; all docs referencing it now resolve. |
| H2 | High | Docs falsely claimed branch already merged/committed | **Fixed.** `EXECUTION-STATE.md`/plan wording updated: feature branch commit, with fast-forward merge to local `main` performed as the final release step after verification. |
| H3 | High | Upstream LICENSE was CRLF (11,558 B) while claimed verbatim; hash mismatched pinned raw | **Fixed.** Replaced with LF-verbatim pinned raw bytes (11,357 B, SHA-256 `c71d239d...`); manifest, NOTICES and Integration hash/reference updated. |
| H4 | High | Docs claimed UI explicitly warned synthetic fixtures were not real inference; UI had no such warning | **Fixed.** UI computes fixture status from `stats.fixtureOnly`/backend and renders explicit `Fixture-only contract test package — NOT real See-through model inference` warning + backend in package summary; E2E asserts it. |
| M1 | Medium | Static preflight snapshot presented as live preflight | **Fixed.** Labeled "Static recorded-host snapshot ... live probing not wired in this build"; docs updated; remaining native launch gap documented. |
| M2 | Medium | "Before processing" source preview/hash claims not implemented in panel | **Fixed.** Panel now shows actual source thumbnail, filename, dimensions, MIME and SHA-256; E2E asserts preview/hash. |
| M3 | Medium | Docs overclaimed per-layer mask/depth correction for imported AI layers | **Corrected scope.** v0.6 docs/UI now explicitly state per-layer derived alpha/layerDepth painting is not implemented; global mask/depth editors remain source/working-buffer tools, imported layers support transform/visibility/lock/opacity/order/rename/undo. |
| M4 | Medium | Registry conflated codeLicense and weightsLicense | **Fixed.** Provenance records distinct `codeLicense`, `weightsLicense`, `inheritedRestrictions`; registry/UI/tests updated. |
| M5 | Medium | Private compute UX lacked transfer summary/unpair; response streaming bounds weaker | **Fixed.** Per-job transfer summary (source name/dims/hash, target, models, stages, assets, retention), Clear/unpair session control, consent reset on edits, streaming bounded response reader; E2E/tests added. Live private server remains explicitly unimplemented/blocked. |
| M6 | Medium | Stale top "v0.2 current state"/"unbounded planning" docs conflicted | **Fixed.** EXECUTION-STATE top and README current implementation updated to v0.6 status; RESEARCH planning heading marked superseded. Older checkpoints remain clearly historical. |
| L1 | Low | Mojibake/encoding damage in docs/UI strings | **Addressed where detected in touched content**: new v0.6 panel/copy and Notice/Integration sections rewritten clean UTF-8. Historical baseline strings elsewhere were left as historical record to avoid unrelated churn. |
| L2 | Low | Placeholder/truncated filenames/hashes in legal notices | **Fixed.** v0.6 notice section rewritten with exact captured names/sizes and authoritative manifest pointers; no placeholder `?` hashes. |
| L3 | Low | Manifest note "LFS oid", test count, fixture stats location wording | **Fixed.** Manifest notes updated; Integration lists 8 package tests / 11 protocol-transport tests; artwork eval references nested `stats.fixtureOnly`. |
| L4 | Low | Upstream checkout check weak | **Fixed** under M3 (untracked/dirty/submodule rejection + pycache isolation). |
| L5 | Low | Alignment metadata only range-checked | **Fixed.** TS/Python validators compute expected pad/scale from source dimensions + inferenceCanvas/upstream resolution and reject mismatches; tests added. |

---

## 3. Post-fix verification (observed)

- `npm run format:check`, `npm run typecheck`, `npm run build`, `npm run desktop:build`: pass.
- `npm test`: **23 files / 185 tests passed**.
- `python -m unittest worker/seethrough/test_worker.py -v`: **12/12 passed**.
- `npm run e2e`: **152/152 checks passed** (includes new camera WebGL refresh, Exact Front
  overlay/export identity, source preview/hash, transfer summary/consent reset/unpair, fixture
  warning, license-ack-gated import).
- Real Windows desktop host `node scripts/desktop-v06-test.mjs`: **7/7 checks passed**.
- Worker preflight CLI on this host: exit 3, `available:false` (unchanged blocker).

## 4. Residual honest limitations / unresolved gates

- **Gate 2/4/7 remain blocked:** no compatible local/private compute host; no real See-through
  inference, real PSD run, raw upstream output inspection, artwork quality evaluation, or
  VRAM/RAM inference benchmark. No weights/private artwork committed.
- **Schema compatibility:** v4 retained by explicit v0.6 task requirement; older v0.5.3 readers
  fail with HASH_MISMATCH on derived projects; v0.6.0+ is required.
- **Per-layer derived alpha/layerDepth painting:** not implemented in v0.6 (review UI import +
  transform/order/opacity/visibility/lock/rename/undo and global source mask/depth editing are
  implemented); required future work.
- **Live private-compute transport & native certificate pinning:** contract/streaming/injected
  verifier tested; no paired server/transport or native pin implementation exists in the desktop
  host; UI live start remains disabled with honest copy.
- **Native host job launch/preflight:** desktop host still only writes saved files; UI local
  preflight is a recorded static snapshot, not live process probing/launch.
- **PSD normalizer branch:** written against pinned source/psd-tools docs but unexecuted here;
  must be validated with real psd-tools output on a compatible host.
