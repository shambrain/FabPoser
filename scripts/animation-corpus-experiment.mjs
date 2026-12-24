// FabPoser v0.10 reproducible FposerLabs corpus experiment.
// Runs the actual TypeScript prototype modules through Vite SSR in Node, writes
// only below FposerLabs/ experiment/report folders, and never modifies sources.
import { createServer } from 'vite';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, arch, totalmem } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const labs = join(root, 'FposerLabs');
const reports = join(labs, 'Reports');
const OUT_DIRS = ['AnimationResearch', 'Segmentation', 'LayerReconstruction', 'Rigging', 'Animation', 'Turntable', '3D', 'Reports'];
for (const name of OUT_DIRS) mkdirSync(join(labs, name), { recursive: true });
mkdirSync(join(reports, 'contact-sheets'), { recursive: true });
const startedAt = new Date().toISOString();
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const nowMs = () => Number(performance.now().toFixed(3));

// --- deterministic PNG writer for experiment artifacts ---
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePng(width, height, channels, data) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 1 ? 0 : 6;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pngColorMode(bytes) {
  const type = bytes[25];
  return { 0: 'Grayscale', 2: 'RGB', 3: 'Indexed', 4: 'Grayscale+Alpha', 6: 'RGBA' }[type] || `PNG color type ${type}`;
}

function checkerComposite(rgba, width, height) {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const checker = ((x >> 4) ^ (y >> 4)) & 1 ? 44 : 28;
      const a = rgba[i + 3] / 255;
      out[i] = Math.round(rgba[i] * a + checker * (1 - a));
      out[i + 1] = Math.round(rgba[i + 1] * a + (checker + 4) * (1 - a));
      out[i + 2] = Math.round(rgba[i + 2] * a + (checker + 10) * (1 - a));
      out[i + 3] = 255;
    }
  }
  return out;
}

function downscale(rgba, width, height, maxSide = 768) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const nw = Math.max(1, Math.round(width * scale));
  const nh = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(height - 1, Math.floor((y / nh) * height));
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(width - 1, Math.floor((x / nw) * width));
      const s = (sy * width + sx) * 4;
      const d = (y * nw + x) * 4;
      out[d] = rgba[s];
      out[d + 1] = rgba[s + 1];
      out[d + 2] = rgba[s + 2];
      out[d + 3] = rgba[s + 3];
    }
  }
  return { width: nw, height: nh, data: out };
}

function writeRgbaPng(file, rgba, width, height, maxSide = 0) {
  const img = maxSide ? downscale(rgba, width, height, maxSide) : { width, height, data: rgba };
  const bytes = encodePng(img.width, img.height, 4, img.data);
  writeFileSync(file, bytes);
  return {
    file: relative(root, file).replace(/\\/g, '/'),
    width: img.width,
    height: img.height,
    bytes: bytes.length,
    sha256: sha256(bytes),
  };
}

function writeGrayPng(file, data, width, height) {
  const bytes = encodePng(width, height, 1, data);
  writeFileSync(file, bytes);
  return { file: relative(root, file).replace(/\\/g, '/'), width, height, bytes: bytes.length, sha256: sha256(bytes) };
}

function slugify(rel) {
  const base =
    rel
      .replace(/\.png$/i, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 44) || 'asset';
  return `${base}-${sha256(Buffer.from(rel)).slice(0, 8)}`;
}

function listSourceAssets() {
  const files = [];
  for (const entry of readdirSync(labs, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.png')) files.push(entry.name);
    else if (entry.isDirectory() && !OUT_DIRS.includes(entry.name)) {
      for (const child of readdirSync(join(labs, entry.name), { withFileTypes: true })) {
        if (child.isFile() && child.name.toLowerCase().endsWith('.png')) files.push(join(entry.name, child.name));
      }
    }
  }
  return files.sort((a, b) => a.localeCompare(b));
}

// Per-asset experiment intent (candidate suitability/categories are metadata,
// not ground-truth segmentation masks).
const ASSET_META = {
  'champ.png': {
    categories: ['character illustrations', 'characters with accessories', 'flat-color background'],
    candidateTestCategory: 'Characters with accessories',
    prompt: 'character',
    keyMode: 'explicit-sampled-white',
    keyColor: '#ffffff',
    suitability: {
      segmentation: 'strong',
      layerReconstruction: 'usable',
      rigging: 'strong',
      animation: 'strong',
      turntable: 'blocked-no-depth',
      threeD: 'not-executed',
    },
    note: 'Flat white backdrop; character with cap/hoodie/accessories and outline edges.',
  },
  'DEFAULT.png': {
    categories: ['character illustrations', 'difficult edge cases', 'opaque complex/colored background'],
    candidateTestCategory: 'Character illustration — difficult opaque background',
    prompt: 'character',
    keyMode: 'none-complex-opaque',
    suitability: {
      segmentation: 'difficult',
      layerReconstruction: 'difficult',
      rigging: 'usable-after-manual-mask',
      animation: 'usable',
      turntable: 'blocked-no-depth',
      threeD: 'not-executed',
    },
    note: 'Large 2164x2159 opaque character illustration; no transparent alpha and no safe automatic flat-color key.',
  },
  'Full test by auto assignign and creating objects with masking.png': {
    categories: ['multiple-object compositions', 'scenery', 'sprite-sheet-like multi-element illustration', 'difficult edge cases'],
    candidateTestCategory: 'Multiple-object composition — opaque scene',
    prompt: '',
    keyMode: 'none-complex-opaque',
    suitability: {
      segmentation: 'difficult',
      layerReconstruction: 'difficult',
      rigging: 'not-run-unseparated',
      animation: 'usable-after-correction',
      turntable: 'blocked-no-depth',
      threeD: 'not-executed',
    },
    note: 'Opaque multi-element scene with sky/hills/ground/creatures/objects; exact-color border key is unsafe.',
  },
  'GenerateImage_lxs2vhmh_parallax_view.png': {
    categories: ['character illustrations', 'flat-color background', 'difficult edge cases'],
    candidateTestCategory: 'Character illustration — flat grey background (private)',
    prompt: 'character',
    keyMode: 'explicit-corner-grey',
    keyColor: '#bfbfbf',
    suitability: {
      segmentation: 'usable',
      layerReconstruction: 'usable',
      rigging: 'usable',
      animation: 'strong',
      turntable: 'blocked-no-depth',
      threeD: 'not-executed',
    },
    note: 'Private character illustration with near-uniform grey backdrop; exact border suggestions fragmented by slight color variation; explicit sampled key used for experiment only.',
  },
  'projectfile.png': {
    categories: ['character illustrations', 'transparent or isolated object', 'difficult edge cases'],
    candidateTestCategory: 'Transparent character illustration with partial-alpha edges',
    prompt: 'character',
    keyMode: 'existing-alpha',
    suitability: {
      segmentation: 'usable',
      layerReconstruction: 'usable',
      rigging: 'usable',
      animation: 'strong',
      turntable: 'blocked-no-depth',
      threeD: 'not-executed',
    },
    note: 'RGBA with transparent corners and semi-transparent edges; extraction must preserve existing alpha.',
  },
  'rabbit with objects\\Benjamin.png': {
    categories: ['character illustrations', 'transparent or isolated object', 'difficult edge cases'],
    candidateTestCategory: 'Transparent creature/character illustration',
    prompt: 'creature',
    keyMode: 'existing-alpha',
    suitability: {
      segmentation: 'strong',
      layerReconstruction: 'usable',
      rigging: 'strong',
      animation: 'strong',
      turntable: 'blocked-no-depth',
      threeD: 'not-executed',
    },
    note: 'Transparent blue rabbit character with fine ear/limb edges.',
  },
  'rabbit with objects\\hammer.png': {
    categories: ['prop/weapon', 'transparent or isolated object', 'difficult edge cases'],
    candidateTestCategory: 'Transparent prop / weapon',
    prompt: 'weapon',
    keyMode: 'existing-alpha',
    suitability: {
      segmentation: 'strong',
      layerReconstruction: 'usable',
      rigging: 'strong',
      animation: 'strong',
      turntable: 'blocked-no-depth',
      threeD: 'not-executed',
    },
    note: 'Transparent wooden hammer prop with soft partial-alpha edges.',
  },
  'sss2.png': {
    categories: ['transparent aircraft/vehicles', 'transparent or isolated object'],
    candidateTestCategory: 'Transparent aircraft / vehicle',
    prompt: 'aircraft',
    keyMode: 'existing-alpha',
    suitability: {
      segmentation: 'strong',
      layerReconstruction: 'usable',
      rigging: 'strong',
      animation: 'strong',
      turntable: 'blocked-no-depth',
      threeD: 'not-executed',
    },
    note: 'Transparent spacecraft/futuristic aircraft; mechanical rig template target.',
  },
  'tempjet.png': {
    categories: ['transparent aircraft/vehicles', 'transparent or isolated object'],
    candidateTestCategory: 'Transparent aircraft / vehicle',
    prompt: 'aircraft',
    keyMode: 'existing-alpha',
    suitability: {
      segmentation: 'strong',
      layerReconstruction: 'usable',
      rigging: 'strong',
      animation: 'strong',
      turntable: 'blocked-no-depth',
      threeD: 'not-executed',
    },
    note: 'Transparent red/grey aircraft; mechanical rig template target.',
  },
};

function tintOverlay(source, width, height, proposals, mapping) {
  const out = checkerComposite(source, width, height);
  const palette = [
    [255, 122, 69],
    [91, 141, 239],
    [78, 190, 108],
    [187, 128, 245],
    [255, 209, 102],
    [64, 201, 198],
    [239, 110, 160],
    [176, 190, 80],
  ];
  for (const proposal of proposals) {
    const color = palette[(mapping.get(proposal.id) ?? 0) % palette.length];
    const { mask } = proposal;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const x = i % width;
      const y = (i - x) / width;
      const boundary =
        x === 0 || y === 0 || x === width - 1 || y === height - 1 || !mask[i - 1] || !mask[i + 1] || !mask[i - width] || !mask[i + width];
      const o = i * 4;
      const strength = boundary ? 0.95 : 0.38;
      out[o] = Math.round(out[o] * (1 - strength) + color[0] * strength);
      out[o + 1] = Math.round(out[o + 1] * (1 - strength) + color[1] * strength);
      out[o + 2] = Math.round(out[o + 2] * (1 - strength) + color[2] * strength);
    }
  }
  return out;
}

function holesOverlay(backgroundRgba, width, height, holes, reconstruction) {
  const out = checkerComposite(backgroundRgba, width, height);
  for (let i = 0; i < holes.mask.length; i++) {
    if (!holes.mask[i]) continue;
    const o = i * 4;
    const color = reconstruction.unresolvedMask[i] ? [235, 64, 64] : [245, 170, 60];
    const strength = reconstruction.unresolvedMask[i] ? 0.78 : 0.42;
    out[o] = Math.round(out[o] * (1 - strength) + color[0] * strength);
    out[o + 1] = Math.round(out[o + 1] * (1 - strength) + color[1] * strength);
    out[o + 2] = Math.round(out[o + 2] * (1 - strength) + color[2] * strength);
  }
  return out;
}

async function main() {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  try {
    const png = await server.ssrLoadModule('/src/lib/png.ts');
    const extraction = await server.ssrLoadModule('/src/animation/semanticExtraction.ts');
    const sceneGraph = await server.ssrLoadModule('/src/animation/sceneGraph.ts');
    const rigTemplates = await server.ssrLoadModule('/src/animation/rigTemplates.ts');
    const recording = await server.ssrLoadModule('/src/animation/recording.ts');
    const evaluator = await server.ssrLoadModule('/src/animation/evaluator.ts');
    const turntable = await server.ssrLoadModule('/src/animation/turntable.ts');
    const persistence = await server.ssrLoadModule('/src/animation/persistence.ts');

    const relPaths = listSourceAssets();
    const beforeHashes = new Map(relPaths.map((rel) => [rel, sha256(readFileSync(join(labs, rel)))]));
    const manifest = {
      kind: 'fabposer-v010-corpus-manifest',
      generatedAt: startedAt,
      root: 'FposerLabs',
      privacy: 'Private artwork is not committed; only relative paths, dimensions, hashes and experiment metadata are recorded here.',
      assets: [],
    };
    const benchmark = {
      kind: 'fabposer-v010-corpus-benchmark',
      startedAt,
      runtime: {
        node: process.version,
        platform: `${platform()} ${release()} ${arch()}`,
        cpu: cpus()[0]?.model ?? 'unknown',
        logicalCpus: cpus().length,
        totalMemoryGb: Number((totalmem() / 1024 ** 3).toFixed(1)),
      },
      evaluator: 'FabPoser v0.10 deterministic classical extraction prototype (no AI model executed)',
      modelRevision: null,
      baselineCommit: '6f4716e62385e4977f8924811249254474626dcd',
      config: {
        maxExtractionPixels: extraction.MAX_EXTRACTION_PIXELS,
        minComponentAreaRule: 'max(16, floor(width*height*0.0005))',
        maxObjects: 8,
        maxHoleRadius: 16,
        reconstruction: 'bounded nearest visible source pixel clone (4-neighbour BFS)',
        rigTemplates: true,
        turntablePosePlansOnly: true,
        groundTruthAvailable: false,
      },
      manualCorrections: [],
      assets: [],
      failures: [],
    };

    for (let assetIndex = 0; assetIndex < relPaths.length; assetIndex++) {
      const rel = relPaths[assetIndex];
      const abs = join(labs, rel);
      const sourceBytes = readFileSync(abs);
      const sourceHash = beforeHashes.get(rel);
      const slug = slugify(rel);
      const meta = ASSET_META[rel] || {
        categories: ['unclassified'],
        candidateTestCategory: 'Unclassified local asset',
        prompt: '',
        keyMode: 'existing-alpha-or-none',
        suitability: {},
        note: 'No manual metadata entry; generic experiment only.',
      };
      const transcript = {
        id: `asset-${assetIndex + 1}`,
        relativePath: rel.replace(/\\/g, '/'),
        slug,
        fileType: 'PNG',
        bytes: sourceBytes.length,
        sha256: sourceHash,
        experimentStatus: 'ok',
        failure: null,
      };
      const benchmarkEntry = {
        relativePath: rel.replace(/\\/g, '/'),
        slug,
        sourceSha256: sourceHash,
        status: 'ok',
        timingMs: {},
        metrics: {},
        outputs: {},
        warnings: [],
        note: meta.note,
      };
      try {
        // File header metadata (before decode) from PNG IHDR.
        const width = sourceBytes.readUInt32BE(16);
        const height = sourceBytes.readUInt32BE(20);
        const t0 = nowMs();
        const decoded = await png.decodePng(new Uint8Array(sourceBytes));
        const decodeMs = nowMs() - t0;
        if (decoded.width !== width || decoded.height !== height) throw new Error('Decoded dimensions differ from IHDR.');
        const image = { width: decoded.width, height: decoded.height, data: decoded.rgba };
        let transparentPixels = 0;
        let partialAlphaPixels = 0;
        let opaquePixels = 0;
        for (let i = 3; i < image.data.length; i += 4) {
          const a = image.data[i];
          if (a === 0) transparentPixels++;
          else if (a === 255) opaquePixels++;
          else partialAlphaPixels++;
        }
        const hasAlpha = transparentPixels > 0 || partialAlphaPixels > 0;
        Object.assign(transcript, {
          width,
          height,
          colorMode: pngColorMode(sourceBytes),
          hasAlpha,
          alpha: { transparentPixels, opaquePixels, partialAlphaPixels },
          candidateTestCategory: meta.candidateTestCategory,
          categories: meta.categories,
          suitability: meta.suitability,
          experimentConfig: { prompt: meta.prompt, keyMode: meta.keyMode },
        });

        const segDir = join(labs, 'Segmentation', slug);
        const layerDir = join(labs, 'LayerReconstruction', slug);
        const rigDir = join(labs, 'Rigging', slug);
        const animDir = join(labs, 'Animation', slug);
        const turnDir = join(labs, 'Turntable', slug);
        for (const dir of [segDir, layerDir, rigDir, animDir, turnDir]) mkdirSync(dir, { recursive: true });

        const tAnalysis = nowMs();
        const analysis = extraction.analyzeSourceBackground(image);
        const analysisMs = nowMs() - tAnalysis;
        let colorKeyConfig;
        if (meta.keyMode.startsWith('explicit') && meta.keyColor) {
          colorKeyConfig = { enabled: true, keyColor: meta.keyColor, tolerance: 0.08, softness: 0.04, spillRemoval: true, defringe: true };
        } else if (meta.keyMode === 'existing-alpha') {
          colorKeyConfig = { enabled: false, keyColor: '#00ff00', tolerance: 0.12, softness: 0.08, spillRemoval: false, defringe: false };
        } else {
          colorKeyConfig = { enabled: false, keyColor: '#00ff00', tolerance: 0.12, softness: 0.08, spillRemoval: false, defringe: false };
        }

        const tExtract = nowMs();
        const result = extraction.runSemanticExtraction(image, {
          sourceSha256: sourceHash,
          colorKey: colorKeyConfig,
          prompt: meta.prompt ? { text: meta.prompt } : undefined,
          minComponentArea: Math.max(16, Math.floor((width * height) / 2000)),
          maxObjects: 8,
          maxHoleRadius: 16,
          reconstructBackground: true,
        });
        const extractionMs = nowMs() - tExtract;

        const proposalMap = new Map(result.proposals.map((p, i) => [p.id, i]));
        const tWrite = nowMs();
        const overlayFile = writeRgbaPng(
          join(segDir, 'overlay.png'),
          tintOverlay(image.data, width, height, result.proposals, proposalMap),
          width,
          height,
          768,
        );
        const keyedFile = writeRgbaPng(
          join(segDir, 'keyed-preview.png'),
          checkerComposite(result.colorKey.rgba, width, height),
          width,
          height,
          768,
        );
        const maskOutputs = [];
        for (let i = 0; i < result.proposals.length; i++) {
          const proposal = result.proposals[i];
          const maskFile = writeGrayPng(join(segDir, `mask-${String(i + 1).padStart(2, '0')}.png`), proposal.mask, width, height);
          maskOutputs.push({ id: proposal.id, nodeId: proposal.nodeId, ...maskFile });
        }
        const backgroundFile = writeRgbaPng(join(layerDir, 'background.png'), result.backgroundRgba, width, height, 0);
        const holesPreviewFile = writeRgbaPng(
          join(layerDir, 'holes-overlay.png'),
          holesOverlay(result.backgroundRgba, width, height, result.holes, result.reconstruction),
          width,
          height,
          768,
        );
        const writeTimeMs = nowMs() - tWrite;
        benchmarkEntry.timingMs.decodePng = decodeMs;
        benchmarkEntry.timingMs.backgroundAnalysis = analysisMs;
        benchmarkEntry.timingMs.extraction = extractionMs;
        benchmarkEntry.timingMs.artifactWrites = writeTimeMs;

        // Build the additive semantic scene bundle from all proposals (approval
        // in the UI remains explicit; this is an offline experiment applying all).
        const approvedIds = result.proposals.map((p) => p.id);
        const bundle = extraction.buildSceneFromExtraction({
          sceneId: `scene:corpus-${slug}`,
          image,
          result,
          approvedIds,
          includeReference: false,
        });
        persistence.sanitizeAnimationBundle(bundle, { width, height, sourceSha256: sourceHash });
        const scene = bundle.scene;
        const objects = scene.nodes.filter((n) => n.role === 'object');

        // Rig + clip experiment per extracted object with compatible template.
        const rigRecords = [];
        let workingScene = scene;
        for (let objIndex = 0; objIndex < objects.length; objIndex++) {
          const node = objects[objIndex];
          const templateId = rigTemplates.selectRigTemplateForCategory(node.category);
          const record = {
            nodeId: node.id,
            name: node.name,
            category: node.category,
            templateId,
            mode: null,
            rigId: null,
            structural: null,
            playback: null,
            sampledFrames: [],
            status: 'ok',
            failure: null,
          };
          if (!templateId) {
            record.status = 'skipped-no-compatible-template';
            record.failure = `No rig template for category "${node.category}".`;
            rigRecords.push(record);
            continue;
          }
          try {
            const rigId = `rig:corpus-${slug}-${String(objIndex + 1).padStart(2, '0')}`;
            const mode = rigTemplates.RIG_TEMPLATES[templateId].defaultMode;
            workingScene = rigTemplates.attachRigForNode(workingScene, node.id, {
              rigId,
              templateId,
              mode,
              meshResolution: 3,
            });
            const rig = workingScene.rigs.find((r) => r.id === rigId);
            record.rigId = rigId;
            record.mode = mode;
            record.structural = rigTemplates.validateRig(rig, workingScene);
            const clipId = `clip:corpus-${slug}-${String(objIndex + 1).padStart(2, '0')}`;
            workingScene = recording.beginRecording(workingScene, {
              clipId,
              nodeIds: [node.id],
              name: `Corpus motion ${objIndex + 1}`,
              frameRate: 24,
              loop: true,
            });
            workingScene = sceneGraph.setNodeTransform(workingScene, node.id, {
              x: workingScene.nodes.find((n) => n.id === node.id).transform.x + 36,
              y: workingScene.nodes.find((n) => n.id === node.id).transform.y - 12,
            });
            workingScene = recording.recordNodeTransformAt(workingScene, clipId, node.id, 0.5);
            const bone = rig.bones[Math.min(rig.bones.length - 1, Math.floor(rig.bones.length / 2))];
            if (bone) {
              workingScene = recording.recordTrackKey(
                workingScene,
                clipId,
                { kind: 'bone', targetId: rigId, property: `bone:${bone.id}:rotationDeg` },
                0,
                bone.rotationDeg,
              );
              workingScene = recording.recordTrackKey(
                workingScene,
                clipId,
                { kind: 'bone', targetId: rigId, property: `bone:${bone.id}:rotationDeg` },
                0.5,
                bone.rotationDeg + 20,
              );
            }
            workingScene = recording.finalizeRecording(workingScene, clipId, 1);
            record.playback = evaluator.validateRigPlayback(workingScene, rigId, clipId, { samples: 8 });
            const firstEval = [0, 6, 12, 18, 24].map((frame) => {
              const state = evaluator.evaluateAtFrame(workingScene, clipId, frame, 24);
              const evNode = state.nodes[node.id];
              const evRig = state.rigs[rigId];
              return {
                frame,
                time: state.clipTime,
                nodeTransform: evNode.transform,
                worldBounds: evNode.worldBounds,
                boneRotations: Object.fromEntries(Object.entries(evRig.bones).map(([id, value]) => [id, value.rotationDeg])),
              };
            });
            const secondEval = [0, 6, 12, 18, 24].map((frame) => {
              const state = evaluator.evaluateAtFrame(workingScene, clipId, frame, 24);
              const evNode = state.nodes[node.id];
              const evRig = state.rigs[rigId];
              return {
                frame,
                time: state.clipTime,
                nodeTransform: evNode.transform,
                worldBounds: evNode.worldBounds,
                boneRotations: Object.fromEntries(Object.entries(evRig.bones).map(([id, value]) => [id, value.rotationDeg])),
              };
            });
            record.sampledFrames = firstEval;
            record.deterministic = JSON.stringify(firstEval) === JSON.stringify(secondEval);
            writeFileSync(
              join(rigDir, `rig-${String(objIndex + 1).padStart(2, '0')}.json`),
              JSON.stringify(
                {
                  nodeId: node.id,
                  nodeName: node.name,
                  category: node.category,
                  templateId,
                  mode,
                  rig,
                  structural: record.structural,
                  playback: record.playback,
                  deterministic: record.deterministic,
                },
                null,
                2,
              ),
            );
            const clip = workingScene.clips.find((c) => c.id === clipId);
            writeFileSync(
              join(animDir, `clip-${String(objIndex + 1).padStart(2, '0')}.json`),
              JSON.stringify(
                {
                  clipId,
                  nodeId: node.id,
                  rigId,
                  clip,
                  sampledFrames: firstEval,
                  deterministic: record.deterministic,
                  renderedMotionInspection:
                    'browser E2E covers rendered canvas motion; corpus experiment records evaluated transforms/bones only',
                },
                null,
                2,
              ),
            );
          } catch (err) {
            record.status = 'failed';
            record.failure = err instanceof Error ? err.message : String(err);
          }
          rigRecords.push(record);
        }

        // Turntable pose plans (actual depth-based render capture requires depth;
        // corpus has no depth maps, so no images are invented).
        const posePlans = {};
        for (const count of turntable.TURNTABLE_VIEW_COUNTS) {
          const plan = turntable.turntablePoses(count);
          posePlans[count] = {
            ...plan,
            captureStatus: 'blocked-no-depth-map',
            captureReason: 'Corpus asset has no depth map; depth-based arc capture was not executed.',
          };
        }
        writeFileSync(
          join(turnDir, 'poses.json'),
          JSON.stringify(
            { asset: rel.replace(/\\/g, '/'), sourceSha256: sourceHash, truthLabel: turntable.TURNTABLE_TRUTH_LABEL, plans: posePlans },
            null,
            2,
          ),
        );
        writeFileSync(
          join(labs, '3D', `${slug}.json`),
          JSON.stringify(
            {
              asset: rel.replace(/\\/g, '/'),
              sourceSha256: sourceHash,
              status: 'not-executed',
              reason:
                'No image-to-3D weights were downloaded or executed on this host in v0.10; see docs/research/animation-model-registry.md.',
            },
            null,
            2,
          ),
        );

        const metricsFile = join(segDir, 'metrics.json');
        const layerMetricsFile = join(layerDir, 'metrics.json');
        const segmentationMetrics = {
          asset: rel.replace(/\\/g, '/'),
          sourceSha256: sourceHash,
          sourceUnchanged: sha256(readFileSync(abs)) === sourceHash,
          config: {
            ...colorKeyConfig,
            prompt: meta.prompt || null,
            minComponentArea: Math.max(16, Math.floor((width * height) / 2000)),
            maxObjects: 8,
            maxHoleRadius: 16,
          },
          backgroundAnalysis: analysis,
          colorKey: {
            keyedPixels: result.colorKey.keyedPixels,
            spillRemovedPixels: result.colorKey.spillRemovedPixels,
            existingAlphaPreserved: result.colorKey.existingAlphaPreserved,
          },
          proposals: result.proposals.map((p, i) => ({
            index: i + 1,
            id: p.id,
            nodeId: p.nodeId,
            name: p.name,
            category: p.category,
            confidence: p.confidence,
            classificationReason: p.classificationReason,
            correctionSuggestion: p.correctionSuggestion,
            bounds: p.bounds,
            area: p.area,
            centroid: p.centroid,
            depth: p.depth,
            depthSource: p.depthSource,
            depthConfidence: p.depthConfidence,
            touchesBorder: p.touchesBorder,
            maskSha256: sha256(Buffer.from(p.mask)),
          })),
          stats: result.stats,
          warnings: result.warnings,
          groundTruth: {
            available: false,
            iou: null,
            reason: 'No ground-truth masks were supplied for this private corpus asset; no IoU score was invented.',
          },
          timingMs: { backgroundAnalysis: analysisMs, extraction: extractionMs },
          outputs: { overlay: overlayFile, keyedPreview: keyedFile, masks: maskOutputs },
        };
        writeFileSync(metricsFile, JSON.stringify(segmentationMetrics, null, 2));

        const layerMetrics = {
          asset: rel.replace(/\\/g, '/'),
          sourceSha256: sourceHash,
          sourceUnchanged: sha256(readFileSync(abs)) === sourceHash,
          config: { maxHoleRadius: 16, method: result.reconstruction.method, notTrueRecovery: true },
          holes: result.holes,
          reconstruction: {
            filledPixels: result.reconstruction.filledPixels,
            unresolvedPixels: result.reconstruction.unresolvedPixels,
            holePixels: result.reconstruction.holePixels,
            filledRatio:
              result.reconstruction.holePixels > 0
                ? Number((result.reconstruction.filledPixels / result.reconstruction.holePixels).toFixed(4))
                : 0,
            unresolvedRatio:
              result.reconstruction.holePixels > 0
                ? Number((result.reconstruction.unresolvedPixels / result.reconstruction.holePixels).toFixed(4))
                : 0,
            truth:
              'Filled pixels are derived nearby-source clones, not recovered hidden artwork; unresolved pixels remain transparent in the output background.',
          },
          outputs: { background: backgroundFile, holesOverlay: holesPreviewFile },
          timingMs: { artifactWrites: writeTimeMs },
        };
        writeFileSync(layerMetricsFile, JSON.stringify(layerMetrics, null, 2));

        benchmarkEntry.metrics = {
          width,
          height,
          hasAlpha,
          proposals: result.proposals.length,
          objects: objects.length,
          foregroundPixels: result.stats.foregroundPixels,
          components: result.stats.componentCount,
          holesPixels: result.holes.pixelCount,
          filledPixels: result.reconstruction.filledPixels,
          unresolvedPixels: result.reconstruction.unresolvedPixels,
          rigs: rigRecords.filter((r) => r.rigId).length,
          rigsStructuralValid: rigRecords.filter((r) => r.structural?.ok).length,
          rigsMotionValid: rigRecords.filter((r) => r.playback?.ok).length,
          rigSkips: rigRecords.filter((r) => r.status !== 'ok').length,
          deterministicClips: rigRecords.filter((r) => r.deterministic === true).length,
          sourceUnchanged: sha256(readFileSync(abs)) === sourceHash,
          groundTruthIou: null,
        };
        benchmarkEntry.rigRecords = rigRecords.map((r) => ({
          nodeId: r.nodeId,
          name: r.name,
          category: r.category,
          templateId: r.templateId,
          mode: r.mode,
          status: r.status,
          failure: r.failure,
          structuralOk: r.structural?.ok ?? null,
          structuralErrors: r.structural?.errors ?? null,
          playbackOk: r.playback?.ok ?? null,
          changedBoneIds: r.playback?.changedBoneIds ?? [],
          changedNodeIds: r.playback?.changedNodeIds ?? [],
          issues: r.playback?.issues ?? [],
          deterministic: r.deterministic ?? null,
        }));
        benchmarkEntry.outputs = {
          metrics: relative(root, metricsFile).replace(/\\/g, '/'),
          layerMetrics: relative(root, layerMetricsFile).replace(/\\/g, '/'),
          overlay: overlayFile,
          keyedPreview: keyedFile,
          background: backgroundFile,
          holesOverlay: holesPreviewFile,
          rigs: rigRecords
            .map((r, i) =>
              r.rigId ? relative(root, join(rigDir, `rig-${String(i + 1).padStart(2, '0')}.json`)).replace(/\\/g, '/') : null,
            )
            .filter(Boolean),
          clips: rigRecords
            .map((r, i) =>
              r.rigId ? relative(root, join(animDir, `clip-${String(i + 1).padStart(2, '0')}.json`)).replace(/\\/g, '/') : null,
            )
            .filter(Boolean),
          turntablePlan: relative(root, join(turnDir, 'poses.json')).replace(/\\/g, '/'),
          threeDStatus: relative(root, join(labs, '3D', `${slug}.json`)).replace(/\\/g, '/'),
        };
        benchmarkEntry.warnings = result.warnings;
        manifest.assets.push(transcript);
        benchmark.assets.push(benchmarkEntry);
        console.log(
          `ok ${rel}: ${result.proposals.length} proposals, ${result.reconstruction.filledPixels}/${result.holes.pixelCount} filled, ${rigRecords.filter((r) => r.playback?.ok).length}/${rigRecords.filter((r) => r.rigId).length} rig playback valid`,
        );
      } catch (err) {
        const message = err instanceof Error ? err.stack || err.message : String(err);
        transcript.experimentStatus = 'failed';
        transcript.failure = message;
        benchmarkEntry.status = 'failed';
        benchmarkEntry.failure = message;
        manifest.assets.push(transcript);
        benchmark.assets.push(benchmarkEntry);
        benchmark.failures.push({ relativePath: rel.replace(/\\/g, '/'), error: message });
        console.error(`FAILED ${rel}: ${message}`);
      }
    }

    // Verify no source changed.
    const changed = [];
    for (const rel of relPaths) {
      if (sha256(readFileSync(join(labs, rel))) !== beforeHashes.get(rel)) changed.push(rel);
    }
    if (changed.length > 0) throw new Error(`Source artwork changed: ${changed.join(', ')}`);
    benchmark.totals = {
      assets: manifest.assets.length,
      succeeded: benchmark.assets.filter((a) => a.status === 'ok').length,
      failed: benchmark.failures.length,
      sourceHashesUnchanged: true,
      proposals: benchmark.assets.reduce((n, a) => n + (a.metrics?.proposals ?? 0), 0),
      objects: benchmark.assets.reduce((n, a) => n + (a.metrics?.objects ?? 0), 0),
      rigs: benchmark.assets.reduce((n, a) => n + (a.metrics?.rigs ?? 0), 0),
      rigsStructuralValid: benchmark.assets.reduce((n, a) => n + (a.metrics?.rigsStructuralValid ?? 0), 0),
      rigsMotionValid: benchmark.assets.reduce((n, a) => n + (a.metrics?.rigsMotionValid ?? 0), 0),
      deterministicClips: benchmark.assets.reduce((n, a) => n + (a.metrics?.deterministicClips ?? 0), 0),
      holesPixels: benchmark.assets.reduce((n, a) => n + (a.metrics?.holesPixels ?? 0), 0),
      filledPixels: benchmark.assets.reduce((n, a) => n + (a.metrics?.filledPixels ?? 0), 0),
      unresolvedPixels: benchmark.assets.reduce((n, a) => n + (a.metrics?.unresolvedPixels ?? 0), 0),
      groundTruthIou: null,
      turntableCaptured: 0,
      threeDExecuted: 0,
    };
    benchmark.finishedAt = new Date().toISOString();
    benchmark.summary = {
      groundTruth: 'No ground-truth annotations exist in FposerLabs; IoU is explicitly null and no quality score is invented.',
      turntable:
        'Pose plans for 8/16/24/36 views were generated; actual depth capture was not executed because the corpus has no depth maps.',
      threeD: 'No 3D weights were installed or executed; all assets marked not-executed.',
      motion:
        'Evaluator determinism and structural+motion rig checks were run offline; rendered-motion visual inspection is covered by the browser E2E fixture, not claimed for every corpus asset.',
    };
    writeFileSync(join(reports, 'corpus-manifest.json'), JSON.stringify(manifest, null, 2));
    writeFileSync(join(reports, 'benchmark.json'), JSON.stringify(benchmark, null, 2));
    const manifestLines = [
      '# FposerLabs corpus manifest (v0.10)',
      '',
      `Generated: ${manifest.generatedAt}`,
      '',
      'Private artwork remains only in `FposerLabs/` (git-ignored). This metadata manifest records relative paths, dimensions, color mode, alpha, bytes, SHA-256, categories and experiment suitability.',
      '',
      '| Relative path | Dimensions | Mode | Alpha | Bytes | SHA-256 | Candidate category |',
      '|---|---:|---|---|---:|---|---|',
      ...manifest.assets.map(
        (a) =>
          `| \`${a.relativePath}\` | ${a.width}x${a.height} | ${a.colorMode} | ${a.hasAlpha ? `yes (${a.alpha.transparentPixels} transparent, ${a.alpha.partialAlphaPixels} partial)` : 'no'} | ${a.bytes} | \`${a.sha256}\` | ${a.candidateTestCategory} |`,
      ),
      '',
      '## Suitability notes',
      '',
      ...manifest.assets.map(
        (a) =>
          `- **\`${a.relativePath}\`** — categories: ${a.categories.join(', ')}. Suitability: ${Object.entries(a.suitability)
            .map(([k, v]) => `${k}=${v}`)
            .join(', ')}. ${a.note}`,
      ),
      '',
    ];
    writeFileSync(join(reports, 'corpus-manifest.md'), manifestLines.join('\n'));
    const benchmarkLines = [
      '# FposerLabs v0.10 animation corpus benchmark',
      '',
      `Generated: ${benchmark.finishedAt}`,
      '',
      `Runtime: Node ${benchmark.runtime.node} · ${benchmark.runtime.platform} · ${benchmark.runtime.cpu} (${benchmark.runtime.logicalCpus} logical CPUs) · ${benchmark.runtime.totalMemoryGb} GB RAM.`,
      '',
      `Evaluator: ${benchmark.evaluator}; model revision: none (no AI weights executed).`,
      '',
      '## Aggregate results',
      '',
      `- Assets/manifest entries: ${benchmark.totals.assets} (${benchmark.totals.succeeded} succeeded, ${benchmark.totals.failed} failed)`,
      `- Source hashes unchanged: ${benchmark.totals.sourceHashesUnchanged}`,
      `- Object proposals: ${benchmark.totals.proposals}; scene objects: ${benchmark.totals.objects}`,
      `- Rigs: ${benchmark.totals.rigs} total, ${benchmark.totals.rigsStructuralValid} structurally valid, ${benchmark.totals.rigsMotionValid} structural+motion valid`,
      `- Deterministic evaluated clips: ${benchmark.totals.deterministicClips}`,
      `- Exposed hole pixels: ${benchmark.totals.holesPixels}; bounded-fill filled: ${benchmark.totals.filledPixels}; unresolved: ${benchmark.totals.unresolvedPixels}`,
      `- Ground-truth IoU: null (no annotations supplied)`,
      `- Turntable actual captures: ${benchmark.totals.turntableCaptured}; pose plans generated for 8/16/24/36 views under Turntable/`,
      `- 3D executions: ${benchmark.totals.threeDExecuted}`,
      '',
      '## Per-asset results',
      '',
      '| Asset | Status | Size | Proposals | Objects | Rigs structural/motion | Holes filled/unresolved | Extraction ms | Notes |',
      '|---|---|---:|---:|---:|---|---:|---:|---|',
      ...benchmark.assets.map(
        (a) =>
          `| \`${a.relativePath}\` | ${a.status} | ${a.metrics?.width ?? '?'}x${a.metrics?.height ?? '?'} | ${a.metrics?.proposals ?? 0} | ${a.metrics?.objects ?? 0} | ${a.metrics?.rigsStructuralValid ?? 0}/${a.metrics?.rigs ?? 0} structural, ${a.metrics?.rigsMotionValid ?? 0}/${a.metrics?.rigs ?? 0} playback | ${a.metrics?.filledPixels ?? 0}/${a.metrics?.unresolvedPixels ?? 0} | ${a.timingMs?.extraction ?? '?'} | ${a.status === 'failed' ? String(a.failure).slice(0, 120) : (a.rigRecords || []).map((r) => `${r.category}→${r.templateId ?? 'skip'}`).join(', ')} |`,
      ),
      '',
      '## Truth and limitations',
      '',
      ...Object.values(benchmark.summary).map((v) => `- ${v}`),
      '',
      'Source artwork is preserved byte-for-byte. These are deterministic classical-prototype observations on a private corpus, not state-of-the-art segmentation quality claims. No IoU metric was computed without ground truth.',
      '',
    ];
    writeFileSync(join(reports, 'benchmark.md'), benchmarkLines.join('\n'));

    // Human-reviewable visual contact sheets (Pillow only composes already-saved
    // experiment previews; it never modifies sources).
    const contact = spawnSync(process.env.PYTHON || 'python', [join(root, 'scripts', 'animation-corpus-contact-sheets.py')], {
      cwd: root,
      encoding: 'utf8',
    });
    if (contact.status !== 0) {
      console.error(contact.stdout);
      console.error(contact.stderr);
      throw new Error('Contact sheet generation failed.');
    }
    console.log(contact.stdout.trim());
    console.log(
      `\nCorpus benchmark complete: ${benchmark.totals.assets} assets, ${benchmark.totals.failed} failures, ${benchmark.totals.rigs} rigs.`,
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
