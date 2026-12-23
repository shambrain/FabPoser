# v0.9.1 Live Desktop Model Manager Download Test

**Evidence:** `v091-live-desktop-model-download.json` — **10/10 checks passed** on actual built `FabPoser.Desktop.exe`/WebView2 159.0.4402.72 with isolated user data/model directories and real network access to the pinned public artifact `da2-vits-fp16` (49,642,442 bytes, SHA-256 `2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d5b04`, revision `90095524e6f7b7b806e67a7379054c66d1b64a44`, raw.githubusercontent.com pinned URL).

**Scope:** actual desktop WebView2 UI flow, not a CLI/Node-only download. Production installer signing and clean-VM validation are separate gates.

## Product defects found and fixed by this live test

1. **Progress messages were dropped:** `MainWindow.HandleModelCommandAsync` invoked `PostJson` from a worker-thread progress callback (`DownloadAsync` uses `ConfigureAwait(false)`); WebView2 posting must occur on the WPF UI dispatcher. Progress stayed at 0 in the UI until completion. Fixed by marshaling progress events via `Dispatcher.BeginInvoke` (throttled >=250 ms) and suppressing queued progress after a terminal reply/cancel.
2. **Pinned catalog rejected raw GitHub pinned URLs:** `ModelCacheManager.ValidatePinnedDownload` required a `/resolve/<rev>/` URL shape, rejecting the registry's raw.githubusercontent.com pinned URL while accepting Hugging Face. Fixed to validate a 40-hex pinned revision plus exact catalog match; added C# regression coverage.
3. **Model manager UI metadata completeness:** added explicit `Source:` URL(s) and disk preflight (`model size + 32 MB headroom`) lines to each model row (`LeftPanel.tsx`), needed for the UI to identify exact model/revision/license/source/expected disk consumption.

## Independent-review hardening applied afterward

- **Partial-download integrity:** a sidecar `.part.meta` binds expected SHA-256/bytes to the verified prefix length and prefix SHA-256. A corrupt or untrusted partial is discarded before any Range request (`resumedFrom=0`); only sidecar-verified prefixes are resumed.
- **HTTP/range handling:** 206 responses must match expected start, end and total range; transient 408/429/5xx failures keep verified partial data for resume, while permanent 4xx errors remove it.
- **State coordination:** downloads register under the mutation gate, and `DeleteModel`/`CompleteModelAsync` coordinate with active downloads and reject concurrent deletion; delete metadata is validated against the pinned catalog before removing any file.
- **Redirect hardening:** HTTPS redirects are restricted to an exact allowlist of pinned GitHub/Hugging Face CDN hosts (no arbitrary subdomain suffix match). The initial URL remains catalog-pinned to a revision + SHA-256; opaque CDN redirect URLs are accepted only from exact allowlisted hosts and the final bytes are still verified against the pinned SHA-256.
- **Test honesty:** the live test asserts the other Install control exists and is disabled during download; the corrupt-partial check asserts the invalid sidecar is discarded before resume (`resumedFrom=0`).

## Observed 10/10 checks

1. Fresh first-run dialog opens Model Manager; explicitly states no model is downloaded automatically.
2. Model row shows exact id/model variant/precision/providers, size, revision, pinned SHA-256 prefix, license, full pinned source URL and `Disk preflight: requires 79.3 MB free (47.3 MB model + 32.0 MB headroom)`.
3. Clicking Install starts real network download from the desktop UI; progress updates (`1,063,920` bytes observed); other install action exists and is disabled; Cancel button visible.
4. UI Cancel stops the real download, shows cancellation message, keeps bounded partial (`1,260,528 / 49,642,442` bytes in final observed run), no target/installed metadata.
5. Closing/restarting the app during an active download (progress `2,317,872` bytes) keeps partial for ranged resume (`3,382,832` bytes).
6. Relaunch + install resumes with HTTP Range: native log `model-downloaded file=depthanythingv2_model_fp16.onnx bytes=49642442 resumedFrom=3382832`; final file size/SHA-256 match registry; `installed.json` has revision/files/sha; no `.part`/`.meta` remains.
7. Installed row shows `INSTALLED`; duplicate install button absent; explicit delete button present.
8. Delete requires explicit confirmation and explains *Saved projects keep their depth assets.*
9. Confirmed delete removes only cached model files/partials and installed record; unrelated sentinel user project bytes preserved.
10. Corrupt pre-existing partial with an invalid sidecar prefix hash is discarded before Range resume (`resumedFrom=0`); fresh verified installation completes (49,642,442 bytes, expected SHA-256) with no `.part`/`.meta` left.

## Related native/unit coverage

- `ModelCacheManager` / `model-catalog.json` C# tests **18/18** (`v091-model-cache-tests.json`): filename traversal/URL validation and arbitrary-subdomain rejection; fresh verified download; HTTP Range resume; corrupt partial sidecar mismatch discarded before resume; HTTP 503 preserves verified partial for later resume; invalid `Content-Range` total rejected and partial/meta removed; hash mismatch cleanup; oversized rejection; complete metadata; pinned-catalog delete validation; active-download/delete coordination; tampered installed.json protection (outside root and in-cache); stale partial cleanup; pinned raw GitHub acceptance/altered-hash rejection; model-root resolution and host environment metadata.
- `modelManager.test.ts`: disk-space headroom preflight rejects insufficient free bytes, offline/excluded/browser-only states, disk estimate formatting (32 MB headroom) — UI displays the same calculation and error path.
- Existing `desktop-v09-test.mjs` covers manual editing with no model, explicit delete confirmation, user project sentinel preservation and relaunch/reopen.

## Notes / limits

- Real download speed on this host was ~1 MB/s (49 MB run took tens of seconds); test is network-dependent (public raw.githubusercontent.com artifact; no LAN scanning).
- Downloaded model remains under ignored `tests/e2e-output/v091-model-download/`; no weights are committed.
- Model download / progress / resume / restart / corrupt partial recovery / delete are actual desktop UI-observed; "weights referenced by projects" is handled by project-embedded depth assets; deletion never touches saved project files (sentinel verified).
