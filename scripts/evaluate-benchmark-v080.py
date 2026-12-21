#!/usr/bin/env python3
"""v0.8 reconstruction benchmark evaluator (separate from preserved v0.7 metrics).

Evaluates a normalized See-through package against its source artwork with fixed
thresholds and reports segmentation/reconstruction metrics. When the source has
authored transparency, the source alpha channel is used as an *authored* reference
foreground mask (explicitly not model-estimated and not manual pixel-perfect truth);
opaque sources are reported with mask metrics unavailable.
"""
from __future__ import annotations
import argparse, json, hashlib
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

def sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as f:
        for c in iter(lambda: f.read(1 << 20), b''): h.update(c)
    return h.hexdigest()

def load_package(pkg: Path):
    manifest = json.loads((pkg / 'manifest.json').read_text(encoding='utf-8'))
    layers = []
    for l in manifest['layers']:
        rgba = np.asarray(Image.open(pkg / l['rgba']).convert('RGBA'))
        depth = np.asarray(Image.open(pkg / l['depth']).convert('L')) if l.get('depth') else None
        layers.append({'meta': l, 'rgba': rgba, 'depth': depth})
    comp_path = pkg / manifest.get('composite', 'composite.png')
    composite = np.asarray(Image.open(comp_path).convert('RGBA')) if comp_path.exists() else None
    return manifest, layers, composite

def composite_layers(layers, w, h):
    out = np.zeros((h, w, 4), dtype=np.float64)
    rgb = np.zeros((h, w, 3), dtype=np.float64)
    alpha = np.zeros((h, w), dtype=np.float64)
    for l in layers:
        a = (l['rgba'][:, :, 3].astype(np.float64) / 255.0) * float(l['meta'].get('opacity', 1.0))
        if l['meta'].get('mask'):
            m = np.asarray(Image.open(l['meta']['_pkg'] / l['meta']['mask']).convert('L')).astype(np.float64) / 255.0 if False else None
        src_rgb = l['rgba'][:, :, :3].astype(np.float64)
        # straight-alpha over
        out_a = a + alpha * (1 - a)
        safe = np.where(out_a > 0, out_a, 1.0)
        rgb = (src_rgb * a[:, :, None] + rgb * (alpha * (1 - a))[:, :, None]) / safe[:, :, None]
        alpha = out_a
    return np.dstack([np.clip(rgb, 0, 255), np.clip(alpha * 255.0, 0, 255)]).astype(np.uint8)

def boundary(mask: np.ndarray) -> np.ndarray:
    img = Image.fromarray((mask.astype(np.uint8) * 255))
    eroded = np.asarray(img.filter(ImageFilter.MinFilter(3))) > 127
    return mask & ~eroded

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--package-dir', required=True, type=Path)
    ap.add_argument('--source', required=True, type=Path)
    ap.add_argument('--evaluation-id', required=True)
    ap.add_argument('--category', default='REAL_ARTWORK_EVALUATION')
    ap.add_argument('--runtime-json', type=Path, default=None)
    ap.add_argument('--out-json', type=Path, required=True)
    ap.add_argument('--out-dir', type=Path, default=None)
    args = ap.parse_args()
    manifest, layers, composite = load_package(args.package_dir)
    src = np.asarray(Image.open(args.source).convert('RGBA'))
    h, w = src.shape[:2]
    if composite is None:
        composite = composite_layers(layers, w, h)
    if composite.shape[:2] != (h, w):
        composite = np.asarray(Image.fromarray(composite).resize((w, h), Image.Resampling.BILINEAR))
    pred_a = composite[:, :, 3].astype(np.float64) / 255.0
    src_a = src[:, :, 3].astype(np.float64) / 255.0
    transparent_source = bool((src[:, :, 3] < 255).any())
    union = (src_a > 0) | (pred_a > 0)
    rgb_mae_union = float(np.abs(composite[:, :, :3].astype(np.float64) - src[:, :, :3].astype(np.float64))[union].mean()) if union.any() else 0.0
    rgb_mae_all = float(np.abs(composite[:, :, :3].astype(np.float64) - src[:, :, :3].astype(np.float64)).mean())
    alpha_mae = float(np.abs(pred_a - src_a).mean())
    metrics = {
        'compositeRgbMaeUnion0To255': round(rgb_mae_union, 3),
        'compositeRgbMaeAll0To255': round(rgb_mae_all, 3),
        'alphaMae': round(alpha_mae, 6),
        'alphaIouAtThreshold10': round(float(((pred_a > 0.1) & (src_a > 0.1)).sum() / max(1, ((pred_a > 0.1) | (src_a > 0.1)).sum())), 6),
        'sourceTransparent': transparent_source,
    }
    if transparent_source:
        ref = src[:, :, 3] >= 128
        pred = composite[:, :, 3] >= 128
        tp = int((ref & pred).sum()); fp = int((~ref & pred).sum()); fn = int((ref & ~pred).sum())
        precision = tp / max(1, tp + fp); recall = tp / max(1, tp + fn); iou = tp / max(1, tp + fp + fn)
        # Boundary F1 at 1px tolerance
        rb = boundary(ref); pb = boundary(pred)
        def dil(m):
            return np.asarray(Image.fromarray((m.astype(np.uint8) * 255)).filter(ImageFilter.MaxFilter(3))) > 127
        b_prec = float((pb & dil(rb)).sum() / max(1, pb.sum()))
        b_rec = float((rb & dil(pb)).sum() / max(1, rb.sum()))
        b_f1 = 2 * b_prec * b_rec / max(1e-9, b_prec + b_rec)
        metrics['segmentationAgainstAuthoredSourceAlpha'] = {
            'referenceMaskProvenance': 'authored source alpha channel (transparent PNG), threshold 128; not model-estimated, not manual pixel-perfect ground truth',
            'threshold': 128,
            'foregroundPrecision': round(precision, 6),
            'foregroundRecall': round(recall, 6),
            'foregroundIoU': round(iou, 6),
            'boundaryPrecision1px': round(b_prec, 6),
            'boundaryRecall1px': round(b_rec, 6),
            'boundaryF1At1px': round(b_f1, 6),
            'backgroundContaminationFractionOfPredicted': round(fp / max(1, tp + fp), 6),
            'missingForegroundFractionOfReference': round(fn / max(1, tp + fn), 6),
        }
    else:
        metrics['segmentationAgainstAuthoredSourceAlpha'] = {
            'available': False,
            'reason': 'Opaque source has no authored/reference foreground mask; no estimated mask is substituted as ground truth.',
        }
    layer_reports = []
    depth_medians = []
    for l in layers:
        meta = l['meta']; rgba = l['rgba']; depth = l['depth']
        a = rgba[:, :, 3]
        ys, xs = np.nonzero(a > 0)
        cov = float((a >= 128).mean())
        bbox = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1] if len(xs) else None
        med = float(np.median(depth[a >= 128])) if depth is not None and (a >= 128).any() else None
        if med is not None: depth_medians.append((meta['tag'], med, meta['order']))
        # depth discontinuity: mean absolute gradient within alpha
        dgrad = float(np.abs(np.diff(depth.astype(np.float64), axis=1))[a[:, 1:] >= 128].mean()) if depth is not None and (a[:, 1:] >= 128).any() else None
        layer_reports.append({
            'order': meta['order'], 'tag': meta['tag'], 'displayName': meta.get('displayName'),
            'coverageAt128': round(cov, 6), 'alphaNonZeroFraction': round(float((a > 0).mean()), 6),
            'boundingBoxXYXY': bbox, 'depthMedianOverAlpha': med,
            'depthMeanAbsoluteHorizontalGradient': None if dgrad is None else round(dgrad, 3),
            'depthFilePresent': bool(meta.get('depth')),
        })
    metrics['layers'] = layer_reports
    metrics['depthOrdering'] = {'medianDepthByLayer': [{'tag': t, 'median': m, 'order': o} for t, m, o in depth_medians]}
    # semantic flags (not class suppression; reported for review)
    tags = [l['meta']['tag'] for l in layers]
    wing = next((l for l in layers if l['meta']['tag'] == 'wings'), None)
    metrics['semanticObservations'] = {
        'layerCount': len(layers),
        'tags': tags,
        'wingsLayerPresent': wing is not None,
        'wingsLayerCoverageAt128': None if wing is None else round(float((wing['rgba'][:, :, 3] >= 128).mean()), 6),
        'wingsLayerAlphaNonZeroFraction': None if wing is None else round(float((wing['rgba'][:, :, 3] > 0).mean()), 6),
        'opaqueSourceWithLargeWingsLayerFlag': bool((not transparent_source) and wing is not None and (wing['rgba'][:, :, 3] > 0).mean() > 0.15),
        'contentHallucinationNote': 'Large wings layer on an opaque source without wings is flagged as background/semantic confusion for human review; this is an observation flag, not an automatic correction.',
    }
    runtime = json.loads(args.runtime_json.read_text(encoding='utf-8')) if args.runtime_json and args.runtime_json.exists() else None
    result = {
        'schemaVersion': 1, 'evaluationId': args.evaluation_id, 'category': args.category,
        'source': {'filename': args.source.name, 'width': w, 'height': h, 'sha256': sha(args.source)},
        'package': {'manifestSha256': sha(args.package_dir / 'manifest.json'), 'compositeSha256': sha(args.package_dir / manifest.get('composite', 'composite.png')), 'layerCount': len(layers)},
        'upstream': manifest.get('upstream'), 'metrics': metrics, 'runtime': runtime,
        'note': 'Fixed thresholds: foreground alpha >= 128; alpha IoU threshold 10/255. Metrics are computed directly from package/source files; no tuning per artwork.',
    }
    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    if args.out_dir:
        args.out_dir.mkdir(parents=True, exist_ok=True)
        Image.fromarray(composite).save(args.out_dir / 'composite.png')
        src_rgb = Image.fromarray(src[:, :, :3])
        pred_rgb = Image.fromarray(composite[:, :, :3])
        side = Image.new('RGB', (w * 2, h)); side.paste(src_rgb, (0, 0)); side.paste(pred_rgb, (w, 0)); side.save(args.out_dir / 'source-vs-composite.png')
    print(json.dumps({'evaluationId': args.evaluation_id, 'layerCount': len(layers), 'compositeRgbMaeUnion0To255': metrics['compositeRgbMaeUnion0To255'], 'alphaMae': metrics['alphaMae'], 'segmentationAvailable': bool(transparent_source)}, ensure_ascii=False))

if __name__ == '__main__':
    main()
