# v0.8.1 Complete Corpus Quality Scorecard

**Generated from fixed-threshold measurements; poor cases are retained explicitly. Authored source alpha is used as a reference mask only for transparent PNGs; opaque sources have no reference mask and IoU/precision/recall are not reported as objective accuracy.**

Evaluated: **15/15** baseline 512/512, 30-step, NF4, seed 42 runs.

| Artwork | Run | Transparent | Layers | RGB MAE union | Alpha MAE | FG precision | FG recall | FG IoU | Boundary F1@1px | Thin recall | Contam. | Opaque dropped | Flags |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| corpus-angry-anime-girl | `corpus-corpus-angry-anime-girl-512-s30` | yes | 5 | 137.68 | 0.411 | 1.000 | 0.132 | 0.132 | 0.004 | 0.001 | 0.000 | n/a | foreground_recall_below_0.75, boundary_f1_at_1px_below_0.5 |
| corpus-chibi-st-francis | `corpus-corpus-chibi-st-francis-512-s30` | yes | 13 | 48.26 | 0.006 | 0.990 | 0.945 | 0.936 | 0.450 | 0.701 | 0.010 | n/a | boundary_f1_at_1px_below_0.5 |
| corpus-cute-girl | `corpus-corpus-cute-girl-512-s30` | yes | 13 | 17.08 | 0.025 | 0.999 | 0.967 | 0.966 | 0.808 | 0.718 | 0.001 | n/a | depth_high_discontinuity_observation |
| corpus-dibujo-20-2 | `corpus-corpus-dibujo-20-2-512-s30` | yes | 9 | 86.93 | 0.178 | 1.000 | 0.629 | 0.629 | 0.313 | 0.152 | 0.000 | n/a | foreground_recall_below_0.75, boundary_f1_at_1px_below_0.5, depth_high_discontinuity_observation |
| corpus-girl-in-sailor-fuku-publicdomainq | `corpus-corpus-girl-in-sailor-fuku-publicdomainq-512-s30` | yes | 14 | 12.20 | 0.004 | 1.000 | 0.996 | 0.995 | 0.882 | 0.713 | 0.000 | n/a | depth_high_discontinuity_observation |
| corpus-gopher-anime-schoolgirl-with-green-ball | `corpus-corpus-gopher-anime-schoolgirl-with-green-ball-512-s30` | yes | 16 | 15.55 | 0.005 | 0.998 | 0.997 | 0.995 | 0.976 | 0.886 | 0.002 | n/a | depth_high_discontinuity_observation |
| corpus-kuudere-girl | `corpus-corpus-kuudere-girl-512-s30` | yes | 13 | 12.53 | 0.006 | 0.995 | 0.993 | 0.988 | 0.730 | 0.757 | 0.005 | n/a | depth_high_discontinuity_observation |
| corpus-mermaid-paulliu | `corpus-corpus-mermaid-paulliu-512-s30` | yes | 16 | 69.04 | 0.242 | 0.999 | 0.519 | 0.519 | 0.510 | 0.347 | 0.001 | n/a | foreground_recall_below_0.75, depth_high_discontinuity_observation |
| corpus-red-suit-anime-girl-temple | `corpus-corpus-red-suit-anime-girl-temple-512-s30` | no | 13 | 85.33 | 0.736 | n/a | n/a | n/a | n/a | n/a | n/a | 0.745 | opaque_source_background_or_content_dropped, no_reference_mask_metrics_unavailable, depth_high_discontinuity_observation |
| corpus-red-suit-anime-girl-with-board | `corpus-corpus-red-suit-anime-girl-with-board-512-s30` | no | 14 | 38.20 | 0.089 | n/a | n/a | n/a | n/a | n/a | n/a | 0.232 | large_objects_layer_human_review, opaque_source_background_or_content_dropped, no_reference_mask_metrics_unavailable, depth_high_discontinuity_observation |
| corpus-slime-girl | `corpus-corpus-slime-girl-512-s30` | yes | 18 | 30.57 | 0.003 | 0.996 | 0.999 | 0.996 | 0.977 | 0.953 | 0.004 | n/a | large_objects_layer_human_review |
| corpus-thinkchan | `corpus-corpus-thinkchan-512-s30` | no | 14 | 41.35 | 0.408 | n/a | n/a | n/a | n/a | n/a | n/a | 0.425 | opaque_source_background_or_content_dropped, no_reference_mask_metrics_unavailable, depth_high_discontinuity_observation |
| publicdomainq-girl | `anime-girl-512-s30c` | yes | 14 | 37.56 | 0.081 | 0.999 | 0.879 | 0.879 | 0.599 | 0.503 | 0.001 | n/a | none |
| red-suit | `red-suit-512-s30` | no | 15 | 124.75 | 0.652 | n/a | n/a | n/a | n/a | n/a | n/a | 0.697 | large_wings_layer_on_opaque_source_human_review, opaque_source_background_or_content_dropped, no_reference_mask_metrics_unavailable |
| sailor-fuku | `corpus-sailor-fuku-512-s30` | yes | 16 | 16.89 | 0.006 | 0.999 | 0.994 | 0.993 | 0.874 | 0.647 | 0.001 | n/a | multiple_small_disconnected_foreground_components |

## Agent qualitative visual review (NOT an independent human panel)

- **corpus-angry-anime-girl**: poor ? 5 layers
- **corpus-chibi-st-francis**: good character with artifacts ? 13 layers
- **corpus-cute-girl**: good except one eye ? High overall similarity (RGB MAE 17) but a consequential localized facial error.
- **corpus-dibujo-20-2**: partial/poor ? 9 layers
- **corpus-girl-in-sailor-fuku-publicdomainq**: very good ? 14 layers
- **corpus-gopher-anime-schoolgirl-with-green-ball**: very good ? 16 layers
- **corpus-kuudere-girl**: very good ? 13 layers
- **corpus-mermaid-paulliu**: partial ? 16 layers
- **corpus-red-suit-anime-girl-temple**: character extraction good; full-frame scene reconstruction lost ? No reference mask because source has no meaningful transparent background
- **corpus-red-suit-anime-girl-with-board**: good scene retention with partial background drop ? Board and character largely preserved
- **corpus-slime-girl**: partial with semantic hallucination ? High alpha recall (0.999) and RGB MAE 30.6 despite visually significant hallucinated clothing
- **corpus-thinkchan**: partial ? 14 layers
- **publicdomainq-girl**: usable with visible artifacts ? Eyes and face remain recognizable
- **red-suit**: poor background/effect handling; usable character extraction only with correction ? Genuine wings remain possible so no automatic suppression rule was applied
- **sailor-fuku**: good ? 16 layers

## Corpus distributions (no single average hides poor cases)

```json
{
  "compositeRgbMaeUnion0To255": {
    "count": 15,
    "mean": 51.594733,
    "median": 38.198,
    "min": 12.198,
    "max": 137.681
  },
  "alphaMae": {
    "count": 15,
    "mean": 0.190073,
    "median": 0.081113,
    "min": 0.00264,
    "max": 0.735836
  },
  "layerCount": {
    "count": 15,
    "mean": 13.533333,
    "median": 14.0,
    "min": 5.0,
    "max": 18.0
  },
  "foregroundIoU": {
    "count": 11,
    "mean": 0.820707,
    "median": 0.965656,
    "min": 0.132498,
    "max": 0.995673
  },
  "foregroundRecall": {
    "count": 11,
    "mean": 0.82281,
    "median": 0.966631,
    "min": 0.132498,
    "max": 0.999219
  },
  "foregroundPrecision": {
    "count": 11,
    "mean": 0.997724,
    "median": 0.998976,
    "min": 0.989968,
    "max": 1.0
  },
  "boundaryF1At1px": {
    "count": 11,
    "mean": 0.647673,
    "median": 0.730303,
    "min": 0.00413,
    "max": 0.977457
  },
  "thinStructureRecall": {
    "count": 11,
    "mean": 0.579852,
    "median": 0.701447,
    "min": 0.00056,
    "max": 0.953476
  },
  "backgroundContaminationFractionOfPredicted": {
    "count": 11,
    "mean": 0.002276,
    "median": 0.001024,
    "min": 0.0,
    "max": 0.010032
  }
}
```

## Worst cases

```json
{
  "byCompositeRgbMaeUnion": [
    {
      "artworkId": "corpus-angry-anime-girl",
      "value": 137.681
    },
    {
      "artworkId": "red-suit",
      "value": 124.755
    },
    {
      "artworkId": "corpus-dibujo-20-2",
      "value": 86.933
    },
    {
      "artworkId": "corpus-red-suit-anime-girl-temple",
      "value": 85.328
    },
    {
      "artworkId": "corpus-mermaid-paulliu",
      "value": 69.042
    }
  ],
  "byForegroundRecall": [
    {
      "artworkId": "corpus-angry-anime-girl",
      "value": 0.132498
    },
    {
      "artworkId": "corpus-mermaid-paulliu",
      "value": 0.519217
    },
    {
      "artworkId": "corpus-dibujo-20-2",
      "value": 0.629203
    },
    {
      "artworkId": "publicdomainq-girl",
      "value": 0.879201
    },
    {
      "artworkId": "corpus-chibi-st-francis",
      "value": 0.944893
    }
  ],
  "byAlphaMae": [
    {
      "artworkId": "corpus-red-suit-anime-girl-temple",
      "value": 0.735836
    },
    {
      "artworkId": "red-suit",
      "value": 0.652481
    },
    {
      "artworkId": "corpus-angry-anime-girl",
      "value": 0.410818
    },
    {
      "artworkId": "corpus-thinkchan",
      "value": 0.40816
    },
    {
      "artworkId": "corpus-mermaid-paulliu",
      "value": 0.242074
    }
  ]
}
```

## Opaque-source cases (no reference mask)

```json
[
  {
    "artworkId": "corpus-red-suit-anime-girl-temple",
    "layerCount": 13,
    "compositeRgbMaeUnion0To255": 85.328,
    "opaqueSourceDroppedAlphaFraction": 0.744782,
    "observationFlags": [
      "opaque_source_background_or_content_dropped",
      "no_reference_mask_metrics_unavailable",
      "depth_high_discontinuity_observation"
    ]
  },
  {
    "artworkId": "corpus-red-suit-anime-girl-with-board",
    "layerCount": 14,
    "compositeRgbMaeUnion0To255": 38.198,
    "opaqueSourceDroppedAlphaFraction": 0.23168,
    "observationFlags": [
      "large_objects_layer_human_review",
      "opaque_source_background_or_content_dropped",
      "no_reference_mask_metrics_unavailable",
      "depth_high_discontinuity_observation"
    ]
  },
  {
    "artworkId": "corpus-thinkchan",
    "layerCount": 14,
    "compositeRgbMaeUnion0To255": 41.353,
    "opaqueSourceDroppedAlphaFraction": 0.425229,
    "observationFlags": [
      "opaque_source_background_or_content_dropped",
      "no_reference_mask_metrics_unavailable",
      "depth_high_discontinuity_observation"
    ]
  },
  {
    "artworkId": "red-suit",
    "layerCount": 15,
    "compositeRgbMaeUnion0To255": 124.755,
    "opaqueSourceDroppedAlphaFraction": 0.696795,
    "observationFlags": [
      "large_wings_layer_on_opaque_source_human_review",
      "opaque_source_background_or_content_dropped",
      "no_reference_mask_metrics_unavailable"
    ]
  }
]
```

Per-artwork full metrics: `docs/evidence/v081-evaluation-results.json`; per-run files: ignored `tests/e2e-output/real-inference/<run>/eval-v081.json`.

