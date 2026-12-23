# v0.9.1 Independent Read-Only Reviews and Dispositions

Six independent read-only review passes were performed against the v0.9.1 working tree (installer/WebView2/signing, native transport/remote compute, persistence/writer symmetry, model manager/download, reconstruction quality methodology, and compatibility claims). Reviewers made no edits. No unresolved Critical/High findings remain. All High findings and reliability/security-affecting Medium findings were fixed with regression coverage and affected suites were rerun; residual Medium/deferred limits are listed explicitly below and are not presented as fixed.

## 1. Installer / WebView2 / signing

**Findings acted on**
- Production verification did not fully bind the installer to build evidence: a valid PE audit could pass without proving the installer came from the recorded build/stage or that the expected WebView2 variant was staged.
- Inno Setup extraction order could force solid-archive decompression of the full app payload while extracting the WebView2 prerequisite.
- Signing configuration needed fail-closed production behavior, explicit non-production labeling for unsigned/dev-cert outputs, and reliable Installer/uninstaller signing on Windows SDK SignTool.

**Dispositions**
- `release:verify` now requires and cross-checks build evidence: version, installer path/size/SHA-256, staged app file count/bytes, WebView2 mode/filename/size/SHA-256/signature/version, and audits every staged PE; missing/empty stage or mismatched evidence fails closed. Verified PASS for final online/offline unsigned development artifacts (248 files each: 3 our unsigned development artifacts + 245 Microsoft runtime/WebView2 valid, `productionReady:false`) and strict fail-closed rejection of an untrusted dev certificate.
- Inno `[Files]` lists the WebView2 installer first with `Flags: dontcopy noencryption`; generated Inno script copy (`/Sfabposer=$p` with `$q`/`$f`) avoids ISCC quoting failures. Dev-cert integration verified installer, installed `.exe`/`.dll`, and uninstaller signatures + timestamp (`v091-signing-integration.json` 8/8, ephemeral cert removed, `productionReady:false`).
- Signing is fail-closed (`artifact-signing` or `cert-store`; explicit `--unsigned-development` only). The sole HTTP timestamp exception is Microsoft's documented SignTool endpoint `http://timestamp.acs.microsoft.com`; operator overrides must use HTTPS. No production signing credentials exist, so production signing remains **PENDING**.
- Residual operational caveat: online and offline builds share the local staging directory and are therefore not concurrently reproducible; final v0.9.1 evidence is a sequenced snapshot (offline built/verified/lifecycle, then online built/verified/lifecycle). No clean-VM or missing-WebView2-runtime execution is claimed.

## 2. Native transport / remote compute

**Findings acted on**
- Chunked upload cancellation/reaper disposal could race with cleanup/deletion and duplicate first-chunk creation.
- Default worker pairing TTL equaled the client's maximum 2-hour job wait with no margin.
- Explicit certificate-pin adoption left the old active session usable locally, and expiry cleanup did not consistently purge active/prepared pin state.
- Diagnostic result-download throttling needed to affect every chunk so small mock-result cancellation tests have a deterministic window.

**Dispositions**
- Upload completion/cancellation uses a per-upload gate around disposal/deletion; duplicate first-chunk creation is serialized under lock. Native TLS/WebView cancellation suite rerun: **5/5** (`v091-native-tls-cancellation.json`).
- Worker default `SESSION_TTL_S` raised to 4 hours (above the 120-minute max job wait plus preflight/upload/cleanup margin; CLI stays bounded 1 second..24 hours); config test updated. Rotation suite **15/15**, security suite **15/15** rerun on final desktop build.
- `adoptPreparedCertificatePin` clears active session; expired sessions/prepared pins are purged on `isPaired`/`pairing`/adoption; UI adoption revokes the old session while retaining only the prepared pin for that explicit step. Rotation client tests updated/pass.
- Diagnostic `--download-delay-ms` now throttles every chunk including the first.
- Residual/deferred hardening (Medium, documented not fixed): concurrent response-body memory reservation accounting under parallel downloads and Windows ACL enforcement for operator-managed worker private keys remain hardening opportunities; POSIX key mode 0600 is enforced and Windows ACLs remain operator responsibility. All tests remain single-host controlled-certificate integration; production second-PC remote validation is **PENDING**.

## 3. Persistence / writer symmetry

**Findings acted on**
- Native writer accepted depth/mask/scene inputs that the strict parser would later normalize or reject, risking successful-looking saves that reopen differently.
- Writer maximum native project size had drifted from parser limits.
- Recovery evidence needed repeated consecutive failures followed by successful atomic save, not only isolated fault injection.

**Dispositions**
- `projectBinary` builder now validates depth dimensions/data/rawFloat/confidence, `maskEdited`/`workingDepth` lengths, and rejects scenes whose strict sanitize round-trip would normalize or drop fields; native max size matches parser max (`1024 MiB + 4 MiB + 24 B`). Unit suite **34 files / 253 tests** passes.
- C# writer harness expanded and rerun **13/13** (`v091-project-writer-recovery.json`): controlled stage faults, real locked-destination replacement failure, terminated writer child, orphan cleanup, simulated input-stream `ERROR_DISK_FULL`, and three consecutive failed saves preserving the last completed project followed by a successful atomic save.
- Residual/deferred limits: literal constrained-VHD disk-full and electrical power-loss remain **PENDING** (no disposable VM/VHD/admin access); unsaved-work autosave/close dirty guard and browser download/save semantics remain unaddressed/deferred beyond v0.9.1 scope and are documented as limitations, not claimed fixed.

## 4. Model manager / download

**Findings acted on**
- **High:** resumed `.part` bytes were not verified before Range continuation, and 206 handling validated only the Range start, not end/total.
- Transient 5xx/429 failures discarded resumable partial data; delete was not coordinated with active downloads and trusted metadata file lists; late progress callbacks could post after terminal reply/cancel; redirect host checks allowed arbitrary subdomains; test evidence could pass on a missing concurrent-install control and overstated early partial verification.

**Dispositions (all fixed)**
- `.part.meta` now binds expected SHA-256/bytes to verified prefix length + prefix SHA-256; untrusted/corrupt partials are deleted and restarted before any Range request. 206 requires exact start/end/total; 408/429/5xx preserve verified partials, permanent 4xx delete them.
- Download registration, delete, and completion coordinate through the mutation gate; delete refuses active downloads, validates installed revision/file metadata against the pinned catalog, refuses tampered entries inside or outside the cache, and preserves unrelated files/shared references.
- Progress callbacks are terminal/cancel-gated and dispatched on the WPF UI thread. Redirects are limited to an exact HTTPS host allowlist (GitHub/Hugging Face/CDN hosts; arbitrary subdomain suffix matching removed); initial URL remains exact catalog revision/size/SHA pin and final content is SHA-verified. Opaque CDN redirect paths cannot retain the revision path; exact-host allowlisting plus content hash binding is the enforced rule.
- C# model-cache tests **18/18** (`v091-model-cache-tests.json`); live desktop network test rerun **10/10** (`v091-live-desktop-model-download.json`) including real progress, cancel, restart, Range resume, installed metadata, explicit delete, and corrupt-sidecar fresh download (`resumedFrom=0`). Live test now asserts the other Install control exists and is disabled.
- Operational note: CDN host list is exact and fail-closed; if a provider introduces a new CDN hostname, the download fails with an error until the allowlist/catalog is reviewed and updated.

## 5. Reconstruction quality methodology

**Findings acted on**
- Review composite could include pre-existing non-source scene layers, masking missing parts or background contamination in the newly imported candidate.
- Python corpus guardrail contamination calculation differed from the TypeScript metric in the empty-foreground case.
- The historical v090 blind package manifest exposed a seed and per-artwork joining hashes, making it not repository-aware blind.

**Dispositions**
- `ReconstructionPanel` review composite now uses only newly imported `full.layerIds`, excluding pre-existing non-source scene layers from review evidence.
- `scripts/evaluate-quality-guardrails-v090.py` now uses `backgroundContaminationFractionOfPredicted` (parity with TypeScript). Regenerated `v091-quality-guardrails.json` from the immutable 15-art baseline is byte-identical to `v090-quality-guardrails.json` (11/15 flagged; no model/prompt/class output changed).
- Fresh v091 blind package generated under ignored `tests/e2e-output/human-review-v091/package/`; committed `v091-human-review-package.json` omits seed, presentation order, and per-art hashes; organizer key stays ignored; evidence markdown no longer publishes the seed. Historical v090 package is explicitly labeled not repo-aware blind and superseded by v091 for strict panel use.
- Residual known limits: guardrail heuristics (edge-color undefined RGB, alpha<250 drop label, non-spatial placeholders for opaque sources), opaque-background/wings/objects ambiguity with no upstream background class, and independent human artist panel **PENDING** — no reviewers/scores fabricated.

## 6. Compatibility claims

**Findings acted on**
- Hardware profile taxonomy and UI could imply vendor certification or validated acceleration from adapter/vendor presence.
- Windows 10 22H2 lifecycle/ESU status needed explicit compatibility-only treatment and warning.
- Documentation needed to avoid overstating untested Windows 11, NVIDIA/CUDA, Linux/Docker, BF16, and clean-VM support.

**Dispositions**
- Hardware taxonomy distinguishes `vendor-certified`, `capability-validated`, `capability-validated-community`, `experimental`, `fallback`, `unavailable`; `vendorCertified` requires an explicit certification signal, Intel remains experimental, AMD WebGPU is community-validated; UI displays `profile.label · profile.state`. Tests **9/9**.
- Windows 10 22H2 compatibility-only warning added (standard support ended 2025-10-14; consumer ESU ended 2026-10-13; paid/commercial ESU/LTSC not assumed) and docs/matrix state no security-support claim.
- Matrix/README/docs updated to label host evidence as single-machine, not clean VM; NVIDIA/CUDA/Linux/BF16/Windows 11 and vendor certification remain unverified/pending.

## Final regression confirmation

Final observed commands/counts after all fixes are recorded in `docs/evidence/v091-final-regression.md`. External gates remain pending as documented there and in `v091-clean-machine-status.md`, `v091-webview2-deployment.md`, `v091-signing.md`, `v091-remote-compute-status.md`, `v091-reconstruction-review-status.md`, and `v091-storage-literal-volume-status.md`.
