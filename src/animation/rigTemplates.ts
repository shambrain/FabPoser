// Object-specific rig templates (v0.10). Deliberately no universal humanoid
// skeleton: people, aircraft, props and creatures receive separate anatomy.
// Rigid cutout is the default; hybrid/weighted mesh modes are opt-in.

import {
  ID_PATTERN,
  addRig,
  type AnimationScene,
  type BindPoseEntry,
  type Bone,
  type DeformationMode,
  type IkChain,
  type Joint,
  type ObjectNode,
  type Rig,
  type RigAttachment,
  type RigConstraint,
  type RigMesh,
  type RigMode,
  type SceneNodeCategory,
} from './sceneGraph';

export type RigTemplateId = 'humanoid' | 'mechanical-aircraft' | 'prop-pivot' | 'creature';

export interface RigTemplateDefinition {
  id: RigTemplateId;
  name: string;
  defaultMode: RigMode;
  compatibleCategories: SceneNodeCategory[];
  description: string;
}

export const RIG_TEMPLATES: Record<RigTemplateId, RigTemplateDefinition> = {
  humanoid: {
    id: 'humanoid',
    name: 'Humanoid',
    defaultMode: 'rigid-cutout',
    compatibleCategories: ['character', 'character-part'],
    description: 'Head/neck/torso/arms/hands/legs/feet plus face, hair, clothing and accessory pivots.',
  },
  'mechanical-aircraft': {
    id: 'mechanical-aircraft',
    name: 'Mechanical / Aircraft',
    defaultMode: 'rigid-cutout',
    compatibleCategories: ['vehicle', 'mechanical-component'],
    description: 'Body, wings, ailerons, elevator, rudder, propeller, wheels, doors and hinges.',
  },
  'prop-pivot': {
    id: 'prop-pivot',
    name: 'Prop / Weapon',
    defaultMode: 'rigid-cutout',
    compatibleCategories: ['prop', 'weapon'],
    description: 'Main pivot, grip and optional internal component with bounded rotation/translation.',
  },
  creature: {
    id: 'creature',
    name: 'Creature',
    defaultMode: 'rigid-cutout',
    compatibleCategories: ['creature'],
    description: 'Spine, head, jaw, fore/hind limbs, tail, wings and flexible appendages.',
  },
};

interface BoneSpec {
  id: string;
  name: string;
  parentId?: string;
  nx: number;
  ny: number;
  rotationDeg?: number;
  lengthFactor: number;
}

interface AttachmentSpec {
  id: string;
  name: string;
  nx: number;
  ny: number;
  boneId?: string;
}

interface ConstraintSpec {
  id: string;
  type: RigConstraint['type'];
  boneId: string;
  targetSocketId?: string;
  minDeg?: number;
  maxDeg?: number;
  minValue?: number;
  maxValue?: number;
}

interface IkSpec {
  id: string;
  name: string;
  boneIds: string[];
  targetSocketId?: string;
}

interface RigTemplateSpec extends RigTemplateDefinition {
  bones: BoneSpec[];
  sockets: AttachmentSpec[];
  pins: AttachmentSpec[];
  constraints: ConstraintSpec[];
  ikChains: IkSpec[];
  optionalPivotBones?: string[];
}

const HUMANOID: RigTemplateSpec = {
  ...RIG_TEMPLATES.humanoid,
  bones: [
    { id: 'hips', name: 'Hips', nx: 0.5, ny: 0.58, rotationDeg: -90, lengthFactor: 0.1 },
    { id: 'spine', name: 'Spine', parentId: 'hips', nx: 0.5, ny: 0.5, rotationDeg: -90, lengthFactor: 0.1 },
    { id: 'chest', name: 'Torso / Chest', parentId: 'spine', nx: 0.5, ny: 0.4, rotationDeg: -90, lengthFactor: 0.1 },
    { id: 'neck', name: 'Neck', parentId: 'chest', nx: 0.5, ny: 0.32, rotationDeg: -90, lengthFactor: 0.05 },
    { id: 'head', name: 'Head', parentId: 'neck', nx: 0.5, ny: 0.27, rotationDeg: -90, lengthFactor: 0.12 },
    { id: 'face', name: 'Face', parentId: 'head', nx: 0.5, ny: 0.23, rotationDeg: -90, lengthFactor: 0.04 },
    { id: 'hair', name: 'Hair', parentId: 'head', nx: 0.54, ny: 0.2, rotationDeg: -80, lengthFactor: 0.08 },
    { id: 'shoulder.l', name: 'Shoulder L', parentId: 'chest', nx: 0.38, ny: 0.39, rotationDeg: 160, lengthFactor: 0.06 },
    { id: 'upper-arm.l', name: 'Upper Arm L', parentId: 'shoulder.l', nx: 0.34, ny: 0.41, rotationDeg: 150, lengthFactor: 0.11 },
    { id: 'lower-arm.l', name: 'Lower Arm L', parentId: 'upper-arm.l', nx: 0.28, ny: 0.51, rotationDeg: 110, lengthFactor: 0.1 },
    { id: 'hand.l', name: 'Hand L', parentId: 'lower-arm.l', nx: 0.24, ny: 0.6, rotationDeg: 100, lengthFactor: 0.05 },
    { id: 'shoulder.r', name: 'Shoulder R', parentId: 'chest', nx: 0.62, ny: 0.39, rotationDeg: 20, lengthFactor: 0.06 },
    { id: 'upper-arm.r', name: 'Upper Arm R', parentId: 'shoulder.r', nx: 0.66, ny: 0.41, rotationDeg: 30, lengthFactor: 0.11 },
    { id: 'lower-arm.r', name: 'Lower Arm R', parentId: 'upper-arm.r', nx: 0.72, ny: 0.51, rotationDeg: 70, lengthFactor: 0.1 },
    { id: 'hand.r', name: 'Hand R', parentId: 'lower-arm.r', nx: 0.76, ny: 0.6, rotationDeg: 80, lengthFactor: 0.05 },
    { id: 'upper-leg.l', name: 'Upper Leg L', parentId: 'hips', nx: 0.44, ny: 0.6, rotationDeg: 95, lengthFactor: 0.13 },
    { id: 'lower-leg.l', name: 'Lower Leg L', parentId: 'upper-leg.l', nx: 0.43, ny: 0.74, rotationDeg: 92, lengthFactor: 0.12 },
    { id: 'foot.l', name: 'Foot L', parentId: 'lower-leg.l', nx: 0.42, ny: 0.88, rotationDeg: 15, lengthFactor: 0.06 },
    { id: 'upper-leg.r', name: 'Upper Leg R', parentId: 'hips', nx: 0.56, ny: 0.6, rotationDeg: 85, lengthFactor: 0.13 },
    { id: 'lower-leg.r', name: 'Lower Leg R', parentId: 'upper-leg.r', nx: 0.57, ny: 0.74, rotationDeg: 88, lengthFactor: 0.12 },
    { id: 'foot.r', name: 'Foot R', parentId: 'lower-leg.r', nx: 0.58, ny: 0.88, rotationDeg: 165, lengthFactor: 0.06 },
    { id: 'clothing.top', name: 'Clothing Top', parentId: 'chest', nx: 0.5, ny: 0.47, rotationDeg: -90, lengthFactor: 0.14 },
    { id: 'clothing.bottom', name: 'Clothing Bottom', parentId: 'hips', nx: 0.5, ny: 0.62, rotationDeg: -90, lengthFactor: 0.12 },
    { id: 'accessory', name: 'Accessory', parentId: 'chest', nx: 0.6, ny: 0.45, rotationDeg: 40, lengthFactor: 0.07 },
  ],
  sockets: [
    { id: 'socket:hand.l', name: 'Hand L Socket', nx: 0.24, ny: 0.6, boneId: 'hand.l' },
    { id: 'socket:hand.r', name: 'Hand R Socket', nx: 0.76, ny: 0.6, boneId: 'hand.r' },
    { id: 'socket:foot.l', name: 'Foot L Socket', nx: 0.42, ny: 0.9, boneId: 'foot.l' },
    { id: 'socket:foot.r', name: 'Foot R Socket', nx: 0.58, ny: 0.9, boneId: 'foot.r' },
    { id: 'socket:accessory', name: 'Accessory Socket', nx: 0.6, ny: 0.45, boneId: 'accessory' },
  ],
  pins: [{ id: 'pin:chest', name: 'Chest Pin', nx: 0.5, ny: 0.42, boneId: 'chest' }],
  constraints: [
    { id: 'limit:head', type: 'rotation-limit', boneId: 'bone:head', minDeg: -25, maxDeg: 25 },
    { id: 'limit:neck', type: 'rotation-limit', boneId: 'bone:neck', minDeg: -15, maxDeg: 15 },
    { id: 'limit:lower-arm.l', type: 'rotation-limit', boneId: 'bone:lower-arm.l', minDeg: -5, maxDeg: 140 },
    { id: 'limit:lower-arm.r', type: 'rotation-limit', boneId: 'bone:lower-arm.r', minDeg: -140, maxDeg: 5 },
    { id: 'limit:knee.l', type: 'rotation-limit', boneId: 'bone:lower-leg.l', minDeg: -135, maxDeg: 5 },
    { id: 'limit:knee.r', type: 'rotation-limit', boneId: 'bone:lower-leg.r', minDeg: -5, maxDeg: 135 },
  ],
  ikChains: [
    { id: 'ik:arm.l', name: 'Left Arm IK', boneIds: ['bone:upper-arm.l', 'bone:lower-arm.l'], targetSocketId: 'socket:hand.l' },
    { id: 'ik:arm.r', name: 'Right Arm IK', boneIds: ['bone:upper-arm.r', 'bone:lower-arm.r'], targetSocketId: 'socket:hand.r' },
    { id: 'ik:leg.l', name: 'Left Leg IK', boneIds: ['bone:upper-leg.l', 'bone:lower-leg.l'], targetSocketId: 'socket:foot.l' },
    { id: 'ik:leg.r', name: 'Right Leg IK', boneIds: ['bone:upper-leg.r', 'bone:lower-leg.r'], targetSocketId: 'socket:foot.r' },
  ],
  optionalPivotBones: ['face', 'hair', 'clothing.top', 'clothing.bottom', 'accessory'],
};

const AIRCRAFT: RigTemplateSpec = {
  ...RIG_TEMPLATES['mechanical-aircraft'],
  bones: [
    { id: 'body', name: 'Main Body', nx: 0.5, ny: 0.5, rotationDeg: 0, lengthFactor: 0.3 },
    { id: 'nose', name: 'Nose', parentId: 'body', nx: 0.72, ny: 0.5, rotationDeg: 0, lengthFactor: 0.1 },
    { id: 'engine', name: 'Engine', parentId: 'nose', nx: 0.74, ny: 0.52, rotationDeg: 0, lengthFactor: 0.08 },
    { id: 'propeller', name: 'Propeller', parentId: 'nose', nx: 0.8, ny: 0.5, rotationDeg: 90, lengthFactor: 0.16 },
    { id: 'wing.l', name: 'Wing L', parentId: 'body', nx: 0.5, ny: 0.46, rotationDeg: 170, lengthFactor: 0.28 },
    { id: 'wing.r', name: 'Wing R', parentId: 'body', nx: 0.5, ny: 0.54, rotationDeg: 10, lengthFactor: 0.28 },
    { id: 'aileron.l', name: 'Aileron L', parentId: 'wing.l', nx: 0.34, ny: 0.42, rotationDeg: 170, lengthFactor: 0.12 },
    { id: 'aileron.r', name: 'Aileron R', parentId: 'wing.r', nx: 0.34, ny: 0.58, rotationDeg: 10, lengthFactor: 0.12 },
    { id: 'elevator', name: 'Elevator', parentId: 'body', nx: 0.2, ny: 0.5, rotationDeg: 180, lengthFactor: 0.1 },
    { id: 'rudder', name: 'Rudder', parentId: 'elevator', nx: 0.12, ny: 0.5, rotationDeg: -90, lengthFactor: 0.1 },
    { id: 'wheel.l', name: 'Wheel L', parentId: 'body', nx: 0.48, ny: 0.7, rotationDeg: 120, lengthFactor: 0.05 },
    { id: 'wheel.r', name: 'Wheel R', parentId: 'body', nx: 0.52, ny: 0.7, rotationDeg: 60, lengthFactor: 0.05 },
    { id: 'door.l', name: 'Door L', parentId: 'body', nx: 0.46, ny: 0.4, rotationDeg: -90, lengthFactor: 0.08 },
    { id: 'hinge.door.l', name: 'Hinge Door L', parentId: 'door.l', nx: 0.42, ny: 0.36, rotationDeg: -60, lengthFactor: 0.04 },
    { id: 'door.r', name: 'Door R', parentId: 'body', nx: 0.54, ny: 0.6, rotationDeg: 90, lengthFactor: 0.08 },
    { id: 'hinge.door.r', name: 'Hinge Door R', parentId: 'door.r', nx: 0.58, ny: 0.64, rotationDeg: 60, lengthFactor: 0.04 },
  ],
  sockets: [
    { id: 'socket:propeller', name: 'Propeller Socket', nx: 0.82, ny: 0.5, boneId: 'propeller' },
    { id: 'socket:wing.l', name: 'Left Wing Socket', nx: 0.25, ny: 0.36, boneId: 'wing.l' },
    { id: 'socket:wing.r', name: 'Right Wing Socket', nx: 0.25, ny: 0.64, boneId: 'wing.r' },
  ],
  pins: [{ id: 'pin:body', name: 'Body Pin', nx: 0.5, ny: 0.5, boneId: 'body' }],
  constraints: [
    { id: 'limit:propeller', type: 'rotation-limit', boneId: 'bone:propeller', minDeg: -180, maxDeg: 180 },
    { id: 'limit:aileron.l', type: 'rotation-limit', boneId: 'bone:aileron.l', minDeg: -30, maxDeg: 30 },
    { id: 'limit:aileron.r', type: 'rotation-limit', boneId: 'bone:aileron.r', minDeg: -30, maxDeg: 30 },
    { id: 'limit:elevator', type: 'rotation-limit', boneId: 'bone:elevator', minDeg: -25, maxDeg: 25 },
    { id: 'limit:rudder', type: 'rotation-limit', boneId: 'bone:rudder', minDeg: -35, maxDeg: 35 },
    { id: 'limit:door.l', type: 'rotation-limit', boneId: 'bone:door.l', minDeg: -5, maxDeg: 85 },
    { id: 'limit:door.r', type: 'rotation-limit', boneId: 'bone:door.r', minDeg: -85, maxDeg: 5 },
  ],
  ikChains: [],
  optionalPivotBones: ['wheel.l', 'wheel.r', 'door.l', 'door.r'],
};

const PROP: RigTemplateSpec = {
  ...RIG_TEMPLATES['prop-pivot'],
  bones: [
    { id: 'main-pivot', name: 'Main Pivot', nx: 0.5, ny: 0.5, rotationDeg: 0, lengthFactor: 0.2 },
    { id: 'grip', name: 'Grip', parentId: 'main-pivot', nx: 0.5, ny: 0.78, rotationDeg: -90, lengthFactor: 0.12 },
    { id: 'component', name: 'Internal Component', parentId: 'main-pivot', nx: 0.5, ny: 0.38, rotationDeg: 90, lengthFactor: 0.14 },
  ],
  sockets: [{ id: 'socket:grip', name: 'Grip Socket', nx: 0.5, ny: 0.85, boneId: 'grip' }],
  pins: [{ id: 'pin:main-pivot', name: 'Main Pivot Pin', nx: 0.5, ny: 0.5, boneId: 'main-pivot' }],
  constraints: [
    { id: 'limit:main-pivot', type: 'rotation-limit', boneId: 'bone:main-pivot', minDeg: -180, maxDeg: 180 },
    { id: 'limit:component', type: 'rotation-limit', boneId: 'bone:component', minDeg: -45, maxDeg: 45 },
    { id: 'translate:main-pivot', type: 'translation-limit', boneId: 'bone:main-pivot', minValue: -64, maxValue: 64 },
  ],
  ikChains: [],
  optionalPivotBones: ['component'],
};

const CREATURE: RigTemplateSpec = {
  ...RIG_TEMPLATES.creature,
  bones: [
    { id: 'body', name: 'Body', nx: 0.5, ny: 0.55, rotationDeg: 0, lengthFactor: 0.2 },
    { id: 'spine', name: 'Spine', parentId: 'body', nx: 0.45, ny: 0.5, rotationDeg: 170, lengthFactor: 0.16 },
    { id: 'head', name: 'Head', parentId: 'spine', nx: 0.3, ny: 0.4, rotationDeg: 160, lengthFactor: 0.13 },
    { id: 'jaw', name: 'Jaw', parentId: 'head', nx: 0.24, ny: 0.45, rotationDeg: 145, lengthFactor: 0.07 },
    { id: 'limb.front.l', name: 'Front Limb L', parentId: 'body', nx: 0.4, ny: 0.65, rotationDeg: 110, lengthFactor: 0.1 },
    { id: 'limb.front.r', name: 'Front Limb R', parentId: 'body', nx: 0.55, ny: 0.7, rotationDeg: 80, lengthFactor: 0.1 },
    { id: 'limb.back.l', name: 'Back Limb L', parentId: 'body', nx: 0.62, ny: 0.64, rotationDeg: 110, lengthFactor: 0.11 },
    { id: 'limb.back.r', name: 'Back Limb R', parentId: 'body', nx: 0.68, ny: 0.7, rotationDeg: 80, lengthFactor: 0.11 },
    { id: 'tail', name: 'Tail', parentId: 'body', nx: 0.72, ny: 0.55, rotationDeg: 10, lengthFactor: 0.14 },
    { id: 'tail.tip', name: 'Tail Tip', parentId: 'tail', nx: 0.86, ny: 0.5, rotationDeg: 20, lengthFactor: 0.09 },
    { id: 'wing.l', name: 'Wing L', parentId: 'body', nx: 0.48, ny: 0.4, rotationDeg: 150, lengthFactor: 0.22 },
    { id: 'wing.r', name: 'Wing R', parentId: 'body', nx: 0.52, ny: 0.42, rotationDeg: 30, lengthFactor: 0.22 },
    { id: 'appendage', name: 'Flexible Appendage', parentId: 'body', nx: 0.48, ny: 0.48, rotationDeg: -90, lengthFactor: 0.12 },
  ],
  sockets: [
    { id: 'socket:mouth', name: 'Mouth Socket', nx: 0.2, ny: 0.44, boneId: 'jaw' },
    { id: 'socket:back', name: 'Back Socket', nx: 0.55, ny: 0.45, boneId: 'body' },
  ],
  pins: [{ id: 'pin:body', name: 'Body Pin', nx: 0.5, ny: 0.55, boneId: 'body' }],
  constraints: [
    { id: 'limit:head', type: 'rotation-limit', boneId: 'bone:head', minDeg: -35, maxDeg: 35 },
    { id: 'limit:jaw', type: 'rotation-limit', boneId: 'bone:jaw', minDeg: -25, maxDeg: 25 },
    { id: 'limit:tail', type: 'rotation-limit', boneId: 'bone:tail', minDeg: -50, maxDeg: 50 },
    { id: 'limit:tail.tip', type: 'rotation-limit', boneId: 'bone:tail.tip', minDeg: -60, maxDeg: 60 },
    { id: 'limit:appendage', type: 'rotation-limit', boneId: 'bone:appendage', minDeg: -80, maxDeg: 80 },
  ],
  ikChains: [],
  optionalPivotBones: ['tail', 'tail.tip', 'wing.l', 'wing.r', 'appendage'],
};

const TEMPLATE_SPECS: Record<RigTemplateId, RigTemplateSpec> = {
  humanoid: HUMANOID,
  'mechanical-aircraft': AIRCRAFT,
  'prop-pivot': PROP,
  creature: CREATURE,
};

export function selectRigTemplateForCategory(category: SceneNodeCategory): RigTemplateId | null {
  for (const template of Object.values(RIG_TEMPLATES)) {
    if (template.compatibleCategories.includes(category)) return template.id;
  }
  return null;
}

export interface CreateRigOptions {
  rigId?: string;
  templateId?: RigTemplateId;
  mode?: RigMode;
  meshResolution?: number;
  name?: string;
}

export interface RigValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

function clampResolution(value: number | undefined): number {
  if (!Number.isFinite(value)) return 3;
  return Math.min(16, Math.max(2, Math.round(value as number)));
}

export function buildRigMesh(rigId: string, node: ObjectNode, bones: Bone[], mode: RigMode, resolution: number): RigMesh {
  const bounds = node.bounds;
  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);
  const vertices: RigMesh['vertices'] = [];
  const indexByCell = new Map<string, number>();
  for (let row = 0; row < resolution; row++) {
    for (let col = 0; col < resolution; col++) {
      const x = bounds.x + (col / (resolution - 1)) * width;
      const y = bounds.y + (row / (resolution - 1)) * height;
      const nearest = bones
        .map((bone) => ({ bone, d2: (bone.x - x) ** 2 + (bone.y - y) ** 2 + 1 }))
        .sort((a, b) => a.d2 - b.d2 || a.bone.id.localeCompare(b.bone.id))
        .slice(0, 2);
      const raw = nearest.map((entry) => 1 / entry.d2);
      const sum = raw.reduce((acc, value) => acc + value, 0);
      let weights: Array<{ boneId: string; weight: number }>;
      if (nearest.length === 1 || raw.length === 1) {
        weights = [{ boneId: nearest[0].bone.id, weight: 1 }];
      } else {
        const w0 = Math.min(1, Math.max(0.000001, Math.round((raw[0] / sum) * 1_000_000) / 1_000_000));
        const w1 = Math.round((1 - w0) * 1_000_000) / 1_000_000;
        weights =
          w1 > 0
            ? [
                { boneId: nearest[0].bone.id, weight: w0 },
                { boneId: nearest[1].bone.id, weight: Math.max(0.000001, w1) },
              ]
            : [{ boneId: nearest[0].bone.id, weight: 1 }];
        if (weights.length === 2) {
          const other = 1 - weights[0].weight;
          weights[1] = { boneId: nearest[1].bone.id, weight: Math.max(0.000001, Math.round(other * 1_000_000) / 1_000_000) };
          // Rounding guards keep the strict persistence validator's ±0.02 sum contract exact.
          if (Math.abs(weights[0].weight + weights[1].weight - 1) > 0.0001) {
            weights =
              weights.length === 2
                ? [
                    { boneId: nearest[0].bone.id, weight: 0.5 },
                    { boneId: nearest[1].bone.id, weight: 0.5 },
                  ]
                : weights;
          }
        }
      }
      const index = vertices.length;
      indexByCell.set(`${col},${row}`, index);
      vertices.push({ id: `vertex:${index}`, x, y, weights });
    }
  }
  const triangles: Array<[number, number, number]> = [];
  for (let row = 0; row < resolution - 1; row++) {
    for (let col = 0; col < resolution - 1; col++) {
      const a = indexByCell.get(`${col},${row}`)!;
      const b = indexByCell.get(`${col + 1},${row}`)!;
      const c = indexByCell.get(`${col},${row + 1}`)!;
      const d = indexByCell.get(`${col + 1},${row + 1}`)!;
      triangles.push([a, b, c], [b, d, c]);
    }
  }
  const deformationMode: DeformationMode = mode === 'weighted-mesh' ? 'weighted' : mode === 'hybrid' ? 'hybrid' : 'rigid';
  return { id: `mesh:${rigId}`, vertices, triangles, deformationMode };
}

function uniqueRigId(scene: AnimationScene, requested: string | undefined, node: ObjectNode): string {
  if (requested !== undefined) {
    if (!ID_PATTERN.test(requested)) throw new Error('Rig id is invalid.');
    if (scene.rigs.some((r) => r.id === requested)) throw new Error(`Rig "${requested}" already exists.`);
    return requested;
  }
  const base = `rig:${node.id.replace(/^node:/, '')}`.slice(0, 150);
  let candidate = base;
  let counter = 2;
  while (scene.rigs.some((r) => r.id === candidate)) candidate = `${base}-${counter++}`;
  return candidate;
}

/** Create (but do not attach) an object-specific rig for one scene node. */
export function createRigForNode(scene: AnimationScene, nodeId: string, options: CreateRigOptions = {}): Rig {
  const node = scene.nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error(`Node "${nodeId}" does not exist.`);
  if (node.role === 'reference') throw new Error('Immutable reference node cannot receive a rig.');
  if (node.rigId !== null || scene.rigs.some((r) => r.nodeId === nodeId)) {
    throw new Error('Node already has a rig; remove it before adding another.');
  }
  const templateId = options.templateId ?? selectRigTemplateForCategory(node.category);
  if (!templateId)
    throw new Error(`No rig template is available for category "${node.category}"; choose an appropriate object category or template.`);
  const template = TEMPLATE_SPECS[templateId];
  if (!template) throw new Error(`Rig template "${templateId}" is not supported.`);
  if (!template.compatibleCategories.includes(node.category)) {
    throw new Error(`Rig template "${templateId}" is incompatible with category "${node.category}".`);
  }
  const mode = options.mode ?? template.defaultMode;
  if (mode !== 'rigid-cutout' && mode !== 'hybrid' && mode !== 'weighted-mesh') throw new Error('Rig mode is invalid.');
  const rigId = uniqueRigId(scene, options.rigId, node);
  const bounds = node.bounds;
  const minSide = Math.max(1, Math.min(Math.max(1, bounds.width), Math.max(1, bounds.height)));
  const boneById = new Map<string, Bone>();
  const bones: Bone[] = template.bones.map((spec) => {
    const x = bounds.x + spec.nx * Math.max(1, bounds.width);
    const y = bounds.y + spec.ny * Math.max(1, bounds.height);
    const bone: Bone = {
      id: `bone:${spec.id}`,
      name: spec.name,
      parentId: spec.parentId ? `bone:${spec.parentId}` : null,
      length: Math.max(1, spec.lengthFactor * minSide),
      x,
      y,
      rotationDeg: spec.rotationDeg ?? 0,
      bindX: x,
      bindY: y,
      bindRotationDeg: spec.rotationDeg ?? 0,
    };
    boneById.set(bone.id, bone);
    return bone;
  });
  const joints: Joint[] = bones.map((bone) => ({
    id: `joint:${bone.id.replace(/^bone:/, '')}`,
    name: `${bone.name} Joint`,
    x: bone.x,
    y: bone.y,
    boneId: bone.id,
  }));
  const sockets: RigAttachment[] = template.sockets.map((spec) => ({
    id: spec.id,
    name: spec.name,
    x: bounds.x + spec.nx * Math.max(1, bounds.width),
    y: bounds.y + spec.ny * Math.max(1, bounds.height),
    boneId: spec.boneId ? `bone:${spec.boneId}` : null,
  }));
  const pins: RigAttachment[] = template.pins.map((spec) => ({
    id: spec.id,
    name: spec.name,
    x: bounds.x + spec.nx * Math.max(1, bounds.width),
    y: bounds.y + spec.ny * Math.max(1, bounds.height),
    boneId: spec.boneId ? `bone:${spec.boneId}` : null,
  }));
  const constraints: RigConstraint[] = template.constraints.map((spec) => ({
    id: spec.id,
    type: spec.type,
    boneId: spec.boneId,
    ...(spec.targetSocketId ? { targetSocketId: spec.targetSocketId } : {}),
    ...(spec.minDeg !== undefined ? { minDeg: spec.minDeg } : {}),
    ...(spec.maxDeg !== undefined ? { maxDeg: spec.maxDeg } : {}),
    ...(spec.minValue !== undefined ? { minValue: spec.minValue } : {}),
    ...(spec.maxValue !== undefined ? { maxValue: spec.maxValue } : {}),
  }));
  const ikChains: IkChain[] = template.ikChains.map((spec) => ({
    id: spec.id,
    name: spec.name,
    boneIds: [...spec.boneIds],
    targetSocketId: spec.targetSocketId ?? null,
  }));
  for (const constraint of constraints) {
    if (constraint.boneId && !boneById.has(constraint.boneId)) {
      throw new Error(`Rig template "${templateId}" constraint references missing bone "${constraint.boneId}".`);
    }
  }
  const mesh = mode === 'rigid-cutout' ? null : buildRigMesh(rigId, node, bones, mode, clampResolution(options.meshResolution));
  const bindPose: BindPoseEntry[] = bones.map((bone) => ({
    boneId: bone.id,
    x: bone.bindX,
    y: bone.bindY,
    rotationDeg: bone.bindRotationDeg,
  }));
  return {
    id: rigId,
    nodeId,
    templateId,
    name: options.name ?? `${node.name} ${template.name} rig`.slice(0, 120),
    mode,
    bones,
    joints,
    constraints,
    ikChains,
    sockets,
    pins,
    attachments: [],
    bindPose,
    mesh,
    provenance: {
      kind: 'deterministic-heuristic',
      sourceAssetId: 'source',
      sourceSha256: node.provenance.sourceSha256,
      operation: `object-specific ${templateId} rig (${mode})`,
      derivedFrom: ['source', node.id],
    },
    validationState: 'unreviewed',
    confidence: template.compatibleCategories.includes(node.category) ? 0.82 : 0.5,
  };
}

export function attachRigForNode(scene: AnimationScene, nodeId: string, options: CreateRigOptions = {}): AnimationScene {
  const rig = createRigForNode(scene, nodeId, options);
  return addRig(scene, rig);
}

/** Structural rig validation (Rig-C lesson: this is only half of acceptance). */
export function validateRig(rig: Rig, scene?: AnimationScene): RigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!rig || typeof rig !== 'object') return { ok: false, errors: ['Rig is missing.'], warnings };
  if (!ID_PATTERN.test(rig.id)) errors.push('Rig id is invalid.');
  if (!ID_PATTERN.test(rig.templateId)) errors.push('Rig template id is invalid.');
  if (rig.mode !== 'rigid-cutout' && rig.mode !== 'hybrid' && rig.mode !== 'weighted-mesh') errors.push('Rig mode is invalid.');
  if (!Array.isArray(rig.bones) || rig.bones.length === 0) errors.push('Rig has no bones.');
  const boneIds = new Set<string>();
  for (const bone of rig.bones ?? []) {
    if (boneIds.has(bone.id)) errors.push(`Duplicate bone id "${bone.id}".`);
    boneIds.add(bone.id);
    if (
      !Number.isFinite(bone.x) ||
      !Number.isFinite(bone.y) ||
      !Number.isFinite(bone.rotationDeg) ||
      !Number.isFinite(bone.length) ||
      bone.length < 0
    ) {
      errors.push(`Bone "${bone.id}" has invalid transform values.`);
    }
  }
  for (const bone of rig.bones ?? []) {
    if (bone.parentId !== null) {
      if (bone.parentId === bone.id) errors.push(`Bone "${bone.id}" parents itself.`);
      else if (!boneIds.has(bone.parentId)) errors.push(`Bone "${bone.id}" missing parent "${bone.parentId}".`);
    }
    const seen = new Set<string>([bone.id]);
    let cursor = bone.parentId;
    while (cursor) {
      if (seen.has(cursor)) {
        errors.push(`Bone hierarchy contains a cycle at "${bone.id}".`);
        break;
      }
      seen.add(cursor);
      cursor = rig.bones.find((b) => b.id === cursor)?.parentId ?? null;
    }
  }
  const socketIds = new Set<string>();
  const invalidPoint = (point: { x: number; y: number; id: string }) => !Number.isFinite(point.x) || !Number.isFinite(point.y);
  for (const joint of rig.joints ?? []) {
    if (!joint || typeof joint.id !== 'string' || invalidPoint(joint) || !boneIds.has(joint.boneId)) {
      errors.push(`Joint "${joint?.id ?? 'unknown'}" has invalid coordinates or bone reference.`);
    }
  }
  for (const socket of rig.sockets ?? []) {
    if (socketIds.has(socket.id)) errors.push(`Duplicate socket id "${socket.id}".`);
    socketIds.add(socket.id);
    if (!Number.isFinite(socket.x) || !Number.isFinite(socket.y)) errors.push(`Socket "${socket.id}" has invalid coordinates.`);
    if (socket.boneId && !boneIds.has(socket.boneId)) errors.push(`Socket "${socket.id}" references missing bone.`);
  }
  for (const pin of rig.pins ?? []) {
    if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y)) errors.push(`Pin "${pin.id}" has invalid coordinates.`);
    if (pin.boneId && !boneIds.has(pin.boneId)) errors.push(`Pin "${pin.id}" references missing bone.`);
  }
  for (const constraint of rig.constraints ?? []) {
    if (!boneIds.has(constraint.boneId)) errors.push(`Constraint "${constraint.id}" references missing bone "${constraint.boneId}".`);
    if (constraint.targetBoneId && !boneIds.has(constraint.targetBoneId)) {
      errors.push(`Constraint "${constraint.id}" references missing target bone.`);
    }
    if (constraint.targetSocketId && !socketIds.has(constraint.targetSocketId)) {
      errors.push(`Constraint "${constraint.id}" references missing target socket.`);
    }
    if (
      (constraint.targetX !== undefined && !Number.isFinite(constraint.targetX)) ||
      (constraint.targetY !== undefined && !Number.isFinite(constraint.targetY))
    ) {
      errors.push(`Constraint "${constraint.id}" has non-finite IK target coordinates.`);
    }
    if (constraint.type === 'rotation-limit') {
      if (constraint.minDeg === undefined || constraint.maxDeg === undefined)
        errors.push(`Constraint "${constraint.id}" is missing rotation bounds.`);
      else if (!Number.isFinite(constraint.minDeg) || !Number.isFinite(constraint.maxDeg))
        errors.push(`Constraint "${constraint.id}" has non-finite rotation bounds.`);
      else if (constraint.minDeg > constraint.maxDeg) errors.push(`Constraint "${constraint.id}" minDeg exceeds maxDeg.`);
    }
    if (constraint.type === 'translation-limit') {
      if (constraint.minValue === undefined || constraint.maxValue === undefined)
        errors.push(`Constraint "${constraint.id}" is missing translation bounds.`);
      else if (!Number.isFinite(constraint.minValue) || !Number.isFinite(constraint.maxValue))
        errors.push(`Constraint "${constraint.id}" has non-finite translation bounds.`);
      else if (constraint.minValue > constraint.maxValue) errors.push(`Constraint "${constraint.id}" minValue exceeds maxValue.`);
    }
  }
  for (const chain of rig.ikChains ?? []) {
    if (chain.boneIds.length === 0) errors.push(`IK chain "${chain.id}" has no bones.`);
    else if (chain.boneIds.length !== 2) errors.push(`IK chain "${chain.id}" is not a supported two-bone chain.`);
    for (const boneId of chain.boneIds) {
      if (!boneIds.has(boneId)) errors.push(`IK chain "${chain.id}" references missing bone "${boneId}".`);
    }
    if (chain.targetSocketId && !socketIds.has(chain.targetSocketId)) {
      errors.push(`IK chain "${chain.id}" references missing target socket "${chain.targetSocketId}".`);
    }
  }
  if (rig.mode === 'weighted-mesh' && !rig.mesh) errors.push('Weighted-mesh rig mode requires a mesh.');
  if (rig.mesh) {
    const vertexIds = new Set<string>();
    for (const vertex of rig.mesh.vertices) {
      if (vertexIds.has(vertex.id)) errors.push(`Duplicate mesh vertex "${vertex.id}".`);
      vertexIds.add(vertex.id);
      if (!Number.isFinite(vertex.x) || !Number.isFinite(vertex.y)) {
        errors.push(`Mesh vertex "${vertex.id}" has invalid coordinates.`);
      }
      const sum = vertex.weights.reduce((total, w) => total + w.weight, 0);
      if (!Number.isFinite(sum) || Math.abs(sum - 1) > 0.02) {
        errors.push(`Mesh vertex "${vertex.id}" weights sum to ${sum.toFixed(3)} instead of 1.`);
      }
      const vertexBones = new Set<string>();
      for (const weight of vertex.weights) {
        if (!boneIds.has(weight.boneId)) errors.push(`Mesh vertex "${vertex.id}" references missing bone "${weight.boneId}".`);
        if (vertexBones.has(weight.boneId)) errors.push(`Mesh vertex "${vertex.id}" has duplicate influence "${weight.boneId}".`);
        vertexBones.add(weight.boneId);
        if (!Number.isFinite(weight.weight) || weight.weight <= 0 || weight.weight > 1) {
          errors.push(`Mesh vertex "${vertex.id}" has an invalid weight.`);
        }
      }
    }
    for (const [a, b, c] of rig.mesh.triangles) {
      if (!vertexIds.size || !Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(c)) {
        errors.push('Mesh triangle has invalid indices.');
        continue;
      }
      if (a < 0 || b < 0 || c < 0 || a >= rig.mesh.vertices.length || b >= rig.mesh.vertices.length || c >= rig.mesh.vertices.length) {
        errors.push('Mesh triangle references out-of-range vertices.');
        continue;
      }
      if (a === b || b === c || a === c) {
        errors.push('Mesh triangle indices must be distinct.');
        continue;
      }
      const [va, vb, vc] = [rig.mesh.vertices[a], rig.mesh.vertices[b], rig.mesh.vertices[c]];
      const area2 = (vb.x - va.x) * (vc.y - va.y) - (vb.y - va.y) * (vc.x - va.x);
      if (!Number.isFinite(area2) || Math.abs(area2) < 1e-9) errors.push('Mesh triangle has zero area.');
    }
  }
  if (scene) {
    const node = scene.nodes.find((n) => n.id === rig.nodeId);
    if (!node) errors.push(`Rig node "${rig.nodeId}" does not exist.`);
    else {
      if (node.rigId && node.rigId !== rig.id) errors.push('Node rigId does not match this rig.');
      const template = RIG_TEMPLATES[rig.templateId as RigTemplateId];
      if (!template) errors.push(`Unknown rig template "${rig.templateId}".`);
      else if (!template.compatibleCategories.includes(node.category)) {
        errors.push(`Rig template "${rig.templateId}" is incompatible with node category "${node.category}".`);
      }
    }
  }
  if (rig.validationState === 'unreviewed') warnings.push('Rig has not been reviewed by a person.');
  if (rig.confidence < 0.6) warnings.push('Rig confidence is low; inspect bone placement visually.');
  if (rig.mode === 'rigid-cutout' && rig.mesh) {
    warnings.push('Rigid cutout renders the implicit rigid grid; the stored mesh and manual weights are preserved for switching back.');
  }
  return { ok: errors.length === 0, errors, warnings };
}
