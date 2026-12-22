// Quality guardrails for reviewing a See-through reconstruction candidate.
// These are transparent, deterministic review observations computed from the
// authored source alpha and the candidate composite. They never modify model
// outputs, never suppress semantic classes and never invent confidence scores:
// they only surface likely failure cases so the user can reject or correct a
// reconstruction before importing it.
export interface ReconstructionReviewLayer {
  tag: string;
}

export interface ReconstructionQualityInput {
  sourceRgba: Uint8Array;
  compositeRgba: Uint8Array;
  width: number;
  height: number;
  layers: ReconstructionReviewLayer[];
}

export interface ReconstructionQualityMetrics {
  sourceTransparent: boolean;
  sourceOpaqueFraction: number;
  sourceForegroundFraction: number;
  compositeOpaqueFraction: number;
  compositeForegroundFraction: number;
  foregroundPrecision: number | null;
  foregroundRecall: number | null;
  foregroundIoU: number | null;
  opaqueSourceDroppedFraction: number | null;
  edgeColorMae: number | null;
  edgePixelCount: number;
  layerCount: number;
  hasWingsLayer: boolean;
  hasObjectsLayer: boolean;
}

export interface ReconstructionQualityReview {
  level: 'ok' | 'caution' | 'warning';
  warnings: string[];
  metrics: ReconstructionQualityMetrics;
}

export const RECONSTRUCTION_REVIEW_FOREGROUND_RECALL_MIN = 0.75;
export const RECONSTRUCTION_REVIEW_BACKGROUND_CONTAMINATION_MAX = 0.05;
export const RECONSTRUCTION_REVIEW_OPAQUE_DROPPED_MAX = 0.15;
export const RECONSTRUCTION_REVIEW_MIN_LAYER_COUNT = 4;
export const RECONSTRUCTION_REVIEW_EDGE_COLOR_MAE_MAX = 80;

export function reviewReconstructionQuality(input: ReconstructionQualityInput): ReconstructionQualityReview {
  const { sourceRgba, compositeRgba, width, height, layers } = input;
  const pixelCount = Math.max(0, Math.min(width * height, Math.floor(sourceRgba.length / 4), Math.floor(compositeRgba.length / 4)));
  let sourceTransparentPixels = 0;
  let sourceForeground = 0;
  let compositeForeground = 0;
  let truePositive = 0;
  let falsePositive = 0;
  let falseNegative = 0;
  let compositeOpaquePixels = 0;
  let edgePixelCount = 0;
  let edgeColorDiffSum = 0;
  for (let i = 0; i < pixelCount; i++) {
    const sa = sourceRgba[i * 4 + 3];
    const pa = compositeRgba[i * 4 + 3];
    if (sa < 128) sourceTransparentPixels++;
    if (pa >= 250) compositeOpaquePixels++;
    if ((sa > 0 && sa < 250) || (pa > 0 && pa < 250)) {
      edgePixelCount++;
      edgeColorDiffSum +=
        (Math.abs(sourceRgba[i * 4] - compositeRgba[i * 4]) +
          Math.abs(sourceRgba[i * 4 + 1] - compositeRgba[i * 4 + 1]) +
          Math.abs(sourceRgba[i * 4 + 2] - compositeRgba[i * 4 + 2])) /
        3;
    }
    const ref = sa >= 128;
    const pred = pa >= 128;
    if (ref) sourceForeground++;
    if (pred) compositeForeground++;
    if (ref && pred) truePositive++;
    else if (!ref && pred) falsePositive++;
    else if (ref && !pred) falseNegative++;
  }
  const sourceTransparentFraction = pixelCount > 0 ? sourceTransparentPixels / pixelCount : 0;
  // Same threshold as the evaluation methodology: authored alpha is only a usable
  // foreground reference when at least 1% of the source is meaningfully transparent.
  const sourceTransparent = sourceTransparentFraction >= 0.01;
  const sourceForegroundFraction = pixelCount > 0 ? sourceForeground / pixelCount : 0;
  const compositeForegroundFraction = pixelCount > 0 ? compositeForeground / pixelCount : 0;
  const sourceOpaqueFraction = pixelCount > 0 ? (pixelCount - sourceTransparentPixels) / pixelCount : 0;
  const compositeOpaqueFraction = pixelCount > 0 ? compositeOpaquePixels / pixelCount : 0;
  const warnings: string[] = [];
  let warningSeverity = false;
  let foregroundPrecision: number | null = null;
  let foregroundRecall: number | null = null;
  let foregroundIoU: number | null = null;
  let opaqueSourceDroppedFraction: number | null = null;
  if (sourceTransparent) {
    foregroundPrecision = truePositive / Math.max(1, truePositive + falsePositive);
    foregroundRecall = truePositive / Math.max(1, truePositive + falseNegative);
    foregroundIoU = truePositive / Math.max(1, truePositive + falsePositive + falseNegative);
    if (sourceForegroundFraction > 0 && foregroundRecall < RECONSTRUCTION_REVIEW_FOREGROUND_RECALL_MIN) {
      warningSeverity = true;
      warnings.push(
        `Only ${Math.round(foregroundRecall * 100)}% of the authored foreground is retained (review threshold ${Math.round(
          RECONSTRUCTION_REVIEW_FOREGROUND_RECALL_MIN * 100,
        )}%); large parts of the character may be missing.`,
      );
    }
    const contamination = falsePositive / Math.max(1, truePositive + falsePositive);
    if (contamination > RECONSTRUCTION_REVIEW_BACKGROUND_CONTAMINATION_MAX) {
      warningSeverity = true;
      warnings.push(
        `${Math.round(contamination * 100)}% of reconstructed foreground pixels fall outside the authored source alpha; background contamination or mislabeled effects may be present.`,
      );
    }
  } else if (pixelCount > 0) {
    opaqueSourceDroppedFraction = (pixelCount - compositeOpaquePixels) / pixelCount;
    if (opaqueSourceDroppedFraction > RECONSTRUCTION_REVIEW_OPAQUE_DROPPED_MAX) {
      warningSeverity = true;
      warnings.push(
        `${Math.round(opaqueSourceDroppedFraction * 100)}% of the effectively opaque source became transparent; opaque backgrounds or scene elements were removed or reclassified.`,
      );
    }
    warnings.push(
      'The source is effectively opaque; authored alpha cannot verify background separation. Review background/effect leftovers and mislabeled wings/objects layers (no automatic suppression is applied).',
    );
  }
  let edgeColorMae: number | null = null;
  if (sourceTransparent && edgePixelCount > 0) {
    edgeColorMae = edgeColorDiffSum / edgePixelCount;
    if (edgeColorMae > RECONSTRUCTION_REVIEW_EDGE_COLOR_MAE_MAX) {
      warningSeverity = true;
      warnings.push(
        `Transparent edge color differs from the authored source by ${Math.round(edgeColorMae)}/255 on average; matte edge colors or halos may be distorted.`,
      );
    }
  }
  if (pixelCount === 0 || compositeOpaqueFraction < 0.005) {
    warningSeverity = true;
    warnings.push('The reconstructed composite appears nearly empty; reject it or correct the layers before relying on it.');
  }
  const tags = layers.map((l) => l.tag);
  const hasWingsLayer = tags.includes('wings');
  const hasObjectsLayer = tags.includes('objects');
  const layerCount = layers.length;
  if (layerCount < RECONSTRUCTION_REVIEW_MIN_LAYER_COUNT) {
    warningSeverity = true;
    warnings.push(`Only ${layerCount} semantic layer${layerCount === 1 ? '' : 's'} were produced; review for missing character parts.`);
  }
  if (!sourceTransparent && hasWingsLayer) {
    warnings.push(
      'A wings layer was inferred from an effectively opaque source; verify whether it is genuine character anatomy or background/effect misclassification (no automatic suppression is applied).',
    );
  }
  if (hasObjectsLayer) {
    warnings.push('An objects layer is present; review whether it contains real props or background/effect regions before keeping it.');
  }
  const level = warningSeverity ? 'warning' : warnings.length > 0 ? 'caution' : 'ok';
  return {
    level,
    warnings,
    metrics: {
      sourceTransparent,
      sourceOpaqueFraction,
      sourceForegroundFraction,
      compositeOpaqueFraction,
      compositeForegroundFraction,
      foregroundPrecision,
      foregroundRecall,
      foregroundIoU,
      opaqueSourceDroppedFraction,
      edgeColorMae,
      edgePixelCount,
      layerCount,
      hasWingsLayer,
      hasObjectsLayer,
    },
  };
}
