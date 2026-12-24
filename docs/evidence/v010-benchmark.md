# FposerLabs v0.10 animation corpus benchmark

Generated: 2026-12-24T07:41:55.864Z

Runtime: Node v26.12.1 · win32 10.0.19045 x64 · AMD Ryzen 5 7600X 6-Core Processor              (12 logical CPUs) · 31.1 GB RAM.

Evaluator: FabPoser v0.10 deterministic classical extraction prototype (no AI model executed); model revision: none (no AI weights executed).

## Aggregate results

- Assets/manifest entries: 9 (9 succeeded, 0 failed)
- Source hashes unchanged: true
- Object proposals: 9; scene objects: 9
- Rigs: 8 total, 8 structurally valid, 8 structural+motion valid
- Deterministic evaluated clips: 8
- Exposed hole pixels: 10480636; bounded-fill filled: 311076; unresolved: 10169560
- Ground-truth IoU: null (no annotations supplied)
- Turntable actual captures: 0; pose plans generated for 8/16/24/36 views under Turntable/
- 3D executions: 0

## Per-asset results

| Asset | Status | Size | Proposals | Objects | Rigs structural/motion | Holes filled/unresolved | Extraction ms | Notes |
|---|---|---:|---:|---:|---|---:|---:|---|
| `champ.png` | ok | 1024x1024 | 1 | 1 | 1/1 structural, 1/1 playback | 117789/270031 | 86.98099999999977 | character→humanoid |
| `DEFAULT.png` | ok | 2164x2159 | 1 | 1 | 1/1 structural, 1/1 playback | 0/4672076 | 426.5149999999994 | character→humanoid |
| `Full test by auto assignign and creating objects with masking.png` | ok | 2063x1286 | 1 | 1 | 0/0 structural, 0/0 playback | 0/2653018 | 322.91599999999926 | generic→skip |
| `GenerateImage_lxs2vhmh_parallax_view.png` | ok | 1024x1024 | 1 | 1 | 1/1 structural, 1/1 playback | 109839/527855 | 250.07100000000173 | character→humanoid |
| `projectfile.png` | ok | 1024x1024 | 1 | 1 | 1/1 structural, 1/1 playback | 12705/993363 | 73.39000000000306 | character→humanoid |
| `rabbit with objects/Benjamin.png` | ok | 1024x1024 | 1 | 1 | 1/1 structural, 1/1 playback | 32482/143651 | 69.85200000000259 | creature→creature |
| `rabbit with objects/hammer.png` | ok | 1024x1024 | 1 | 1 | 1/1 structural, 1/1 playback | 30346/189085 | 73.88799999999901 | weapon→prop-pivot |
| `sss2.png` | ok | 768x768 | 1 | 1 | 1/1 structural, 1/1 playback | 5043/236594 | 33.88999999999942 | vehicle→mechanical-aircraft |
| `tempjet.png` | ok | 1024x1024 | 1 | 1 | 1/1 structural, 1/1 playback | 2872/483887 | 66.6130000000012 | vehicle→mechanical-aircraft |

## Truth and limitations

- No ground-truth annotations exist in FposerLabs; IoU is explicitly null and no quality score is invented.
- Pose plans for 8/16/24/36 views were generated; actual depth capture was not executed because the corpus has no depth maps.
- No 3D weights were installed or executed; all assets marked not-executed.
- Evaluator determinism and structural+motion rig checks were run offline; rendered-motion visual inspection is covered by the browser E2E fixture, not claimed for every corpus asset.

Source artwork is preserved byte-for-byte. These are deterministic classical-prototype observations on a private corpus, not state-of-the-art segmentation quality claims. No IoU metric was computed without ground truth.
