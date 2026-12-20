# v0.6.1 Real PSD Normalizer Validation — Evidence

**Date:** 2026-12-20  
**Status:** controlled real PSD fixtures implemented and verified with an isolated compatible parser; **real upstream model-generated PSD output remains unvalidated/blocked** (no compatible GPU/Python 3.12/torch/weights and no generated upstream PSD available).

> **2026-12-21 superseding update:** real upstream model-generated PSDs from genuine 30-step pinned runs on two CC0 artworks were normalized and validated with `psd-tools 1.14.2` installed from public PyPI in the isolated Python 3.12 environment (14-layer and 15-layer packages, real built-app import/save/reopen/export). The blocked/1.28.0-only statements below are historical; see `v061-real-backend-validation.md` and `v061-real-artwork-evaluation.md`.

## Parser environment actually used

- Upstream requirement pins `psd-tools[composite]==1.14.2`, but this host's configured PyPI index returned no distribution for 1.14.2 (available versions up to 1.28.0). The pinned dependency caveat is also recorded in `v061-worker-deployment.md`.
- Controlled PSD fixtures were generated and parsed with **psd-tools 1.28.0** installed only into a temporary target directory (`%TEMP%/opencode/psd_tools_env2`), not the repository or global Python. Python 3.15.1, Pillow 13.0.0, Windows 10.
- This validates the normalizer's layer/group extraction logic and error handling, but does **not** constitute verification against the exact pinned 1.14.2 runtime or real upstream outputs.

## Normalizer hardening (actual PSD content)

`worker/seethrough/psd_normalizer.py` now:
- validates PSD canvas equals recorded `frame_size` and depth PSD canvas matches;
- recursively collects pixel layers through nested PSD groups (bottom→top), preserves group hierarchy in manifest `groups` (id/name/parentId/visible/opacity) and layer `groupId`;
- rejects rather than silently drops unsupported non-pixel layer kinds, empty groups, fully transparent/empty layers, duplicate layer tags, invalid tag characters, missing or extra depth layers, and out-of-canvas layer rectangles;
- preserves layer names/tags/display names, visibility, opacity and offsets through the recorded inverse center-square-pad alignment;
- writes per-layer `rgbaSha256`/`depthSha256` asset hashes and a source-aligned `composite.png` (visible layers, opacity applied);
- package validator verifies optional group hierarchy and asset hashes when present.
- TS manifest parser/importer validates and imports optional PSD group hierarchy into nested FabPoser scene groups under the reconstruction root; verified by unit test (plus malformed cycle/unknown group rejection and hash mismatch rejection).

## Controlled fixtures tested (`worker/seethrough/test_psd.py`)

Fixture: 8×8 source PNG, 64×64 PSD canvas/depth PSD, synthetic 4-layer PSD with nested groups (`Body Group` → `Head Group`), offsets, semi-transparent layer alpha, layer opacity 128, hidden layer, per-layer depths and display name override.

Verified:
- layer count/order/tags/names/group hierarchy;
- canvas/frame dimensions and source alignment geometry (pad 0, scale 8/64);
- offsets mapped to expected source pixels (e.g. 48×48 at (8,8) on 64 canvas → 6×6 at (1,1) on 8 source with exact interior RGBA; 32×24 at (16,32) → expected interior);
- soft alpha/interior values (tolerance ±2 due psd-tools alpha round-trip/resampling), hidden visibility and opacity fields;
- depth grayscale extraction values and manifest asset SHA-256 hashes;
- composite PNG exists, is RGBA source-aligned, and blends visible faces/topwear appropriately;
- package validator passes on the generated package;
- malformed cases rejected: invalid depth PSD dimensions, fully transparent/empty layer, out-of-canvas rectangle, missing depth layer, unmatched extra depth layer, invalid tag, unsupported non-pixel kind, empty group.

## Observed commands/results

- `psd-tools` install attempt with exact pin: **failed** (no matching distribution `1.14.2`).
- `python -m unittest discover -s worker/seethrough -p "test_psd.py" -v` with temp `PYTHONPATH` to psd-tools 1.28.0: **2/2 passed**.
- Combined isolated Python tests (worker + installer + PSD): **23/23 passed**.

## Uncompleted validation gate

- No real See-through pipeline output PSDs (`<stem>.psd`, `<stem>_depth.psd`, `<stem>.psd.json`) could be generated on this host; Gate 5/6 real-PSD validation remains blocked until an authorized compatible CUDA host runs pinned inference. The normalizer has not been tested against upstream's real PSDs or with pinned `psd-tools==1.14.2`.
