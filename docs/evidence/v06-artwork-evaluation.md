# v0.6 See-through Artwork Evaluation — BLOCKED / NOT PERFORMED

**Status:** No real See-through artwork evaluation was performed. Gate 4 (actual
inference) is blocked on this host (`docs/evidence/v06-backend-preflight.md`,
`docs/evidence/v06-inference-results.json`), so no real semantic decomposition,
depth prediction, reconstructed composite or layer-order correctness can be evaluated
or claimed.

## What was and was not used

- **Not used / not committed:** private or authorized FposerLabs artwork, private
  output sheets, model weights, temporary worker outputs, any downloaded evaluation
  images.
- **Used only for protocol/UI/importer tests:** a generated synthetic character
  (`tests/fixtures/generated/synthetic-character.png`, 512×512, SHA-256
  `4a91b2c297260c373f83abc999396f34e8ca407a133cf2e5c8848fb1d5b1b22e`) and a generated
  **normalized package fixture** (`scripts/make-seethrough-fixture.mjs`) containing
  four flat synthetic semantic layers (`back hair`, `face`, `topwear`, `front hair`)
  with synthetic grayscale depth maps. Its manifest explicitly records `fixtureOnly:
  true` and `backend: "fixture-local-worker-contract-test"`. This fixture tests the
  package/importer/UI contract; it is **not** See-through output and says nothing
  about anime decomposition quality.
- The v0.5 local artwork evaluation baseline (DA2/DA3 depth) remains in historical
  `docs/evidence/v05-*` and is unrelated to See-through semantic decomposition.

## Why blocked

No compatible runtime/hardware exists locally (Windows 10 19045 + AMD RX 6700 XT,
no CUDA/validated ROCm, no Python 3.12 isolated PyTorch 2.8/diffusers/psd-tools
environment, no weights) and no private compute host is configured. The pinned
`inference/scripts/inference_psd_quantized.py` was not executed.

## Required evaluation for a compatible host (not yet performed)

Use only user-authorized local artwork and keep originals/private outputs out of Git.
Record per source: source SHA-256, dimensions, alpha presence, model revisions/hashes
(from `docs/evidence/v06-model-manifest.json`), worker environment, quantization,
resolutions, steps, seed, per-stage durations, peak RAM/VRAM, raw output tree/hashes
and normalized package manifest hash.

Corpus categories to cover:

1. bust portrait;
2. full-body anime character;
3. multiple overlapping limbs;
4. complex hairstyle;
5. accessories;
6. transparent cutout;
7. complicated clothing;
8. partial alpha;
9. complex original background.

Compare: (1) original source; (2) DA2 Small depth; (3) DA3 Small depth; (4) See-through
anime Marigold depth; (5) semantic layer decomposition; (6) reconstructed front
composite; (7) manually corrected FabPoser scene. Record measurable image/mask
properties and documented artist inspection (silhouette consistency, face/hair
boundaries, thin accessories, alpha edges, background contamination, layer coverage,
duplicates/missing parts, overlap, drawing-order correctness, transparent gaps, depth
discontinuities, front composite consistency). Do not invent a physical depth-accuracy
score where no ground-truth geometry exists, and do not declare See-through better
merely because it creates more layers.

## Honest conclusion

The v0.6 deliverable is the verified integration foundation and evidence of the
blocker. Real artwork evaluation and real inference remain open, explicitly reported
as not done.
