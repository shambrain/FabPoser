// Pure data constants shared by the browser registry and the Node CLI
// fetch-model script (no imports here so plain Node can load it with type
// stripping; see src/models/registry.ts and scripts/fetch-model.mjs).

export const SEETHROUGH_UPSTREAM_REPOSITORY = 'https://github.com/shitagaki-lab/see-through';
export const SEETHROUGH_UPSTREAM_REVISION = 'fc4440db7c076518e313f378e28b1504e9886a95';
/** Exact model revisions pinned by the selected upstream quantization mode. */
export const SEETHROUGH_MODEL_REVISIONS = {
  nf4: {
    layerdiff3d: '96f9311ff449dc86cfaba101ce4dfb4fd4958b80',
    marigold: 'e53b344b5aa5beec7c141bd5601decaaff0898c9',
  },
  none: {
    layerdiff3d: '4477e6ce529bc6a141732e1a55a4932176db3b89',
    marigold: '4f4ffc46050b6feb764b628859968a26e76e6b6a',
  },
} as const;
export type SeeThroughQuantizationMode = keyof typeof SEETHROUGH_MODEL_REVISIONS;

/** Exact pinned weight files (bytes + SHA-256 from Hugging Face LFS metadata). Never bundled. */
export const SEETHROUGH_MODEL_WEIGHT_FILES: Record<string, ReadonlyArray<{ file: string; bytes: number; sha256: string }>> = {
  'seethrough-marigold': [
    {
      file: 'text_encoder/model.safetensors',
      bytes: 680820760,
      sha256: '305b018799a2e1dba83e9db17654309814ff4212e40b8096b237ce2e3794a132',
    },
    {
      file: 'unet/diffusion_pytorch_model.safetensors',
      bytes: 2426482432,
      sha256: 'baf19abcc3b59af0e9a32b19781bf062aa99ced5d6f7d661902b59b0b4e1fb29',
    },
    {
      file: 'vae/diffusion_pytorch_model.safetensors',
      bytes: 167335590,
      sha256: '8d0c34f57abe50f323040f2366c8e22b941068dcdf53c8eb1d6fafb838afecb7',
    },
  ],
  'seethrough-marigold-nf4': [
    {
      file: 'text_encoder/model.safetensors',
      bytes: 264872716,
      sha256: 'acae8b5f8324c2bc87ad94a1cfc8495ce2b8d31b25aa6623f8da0bf1677cc95b',
    },
    {
      file: 'unet/diffusion_pytorch_model.safetensors',
      bytes: 1494967495,
      sha256: 'b66d2601bed0be56b4e17bc38487baf30f458eb91b2934479a2c75efecab8937',
    },
    {
      file: 'vae/diffusion_pytorch_model.safetensors',
      bytes: 167335590,
      sha256: '8d0c34f57abe50f323040f2366c8e22b941068dcdf53c8eb1d6fafb838afecb7',
    },
  ],
  'seethrough-layerdiff3d': [
    {
      file: 'text_encoder/model.safetensors',
      bytes: 246144352,
      sha256: 'e4c36502d1f3fca20e6a8db3af2ab8213bb59178a5ff77aab086f0992cd0237d',
    },
    {
      file: 'text_encoder_2/model.safetensors',
      bytes: 1389382688,
      sha256: 'b361da6fb93514411949c779d3abd7684e19900a6e566eaf64ea5a3697b23a21',
    },
    {
      file: 'trans_vae/diffusion_pytorch_model.safetensors',
      bytes: 210639792,
      sha256: '925ffed4df7b2f57dbb549ac1ef374a26a1ead8d247eaf054dab641f82a8e0b7',
    },
    {
      file: 'unet/diffusion_pytorch_model.safetensors',
      bytes: 8142919672,
      sha256: '05b5cd5ee2cbd7cd9c23008b7f76918cfc8e75aa0c45e7ce4cd1c741629b8f1d',
    },
    {
      file: 'vae/diffusion_pytorch_model.safetensors',
      bytes: 167335590,
      sha256: 'ce4b137acad050c9072769cfb02fdc6ecb8dc0957586db5f6fab71d18103ccc1',
    },
  ],
  'seethrough-layerdiff3d-nf4': [
    {
      file: 'text_encoder/model.safetensors',
      bytes: 124089024,
      sha256: '2a54f4b63f049d5f219b258c2cbdbc32576d3b99d87406d3c6537706eb7c75a2',
    },
    {
      file: 'text_encoder_2/model.safetensors',
      bytes: 485089576,
      sha256: 'f020fa75fa059f09b666bb4afa75c9637425a304a3e37c03e5fc979c2e07cdf7',
    },
    {
      file: 'trans_vae/diffusion_pytorch_model.safetensors',
      bytes: 210639792,
      sha256: '925ffed4df7b2f57dbb549ac1ef374a26a1ead8d247eaf054dab641f82a8e0b7',
    },
    {
      file: 'unet/diffusion_pytorch_model.safetensors',
      bytes: 2774123207,
      sha256: '854ce2d0cb639416b9e5eadf95c4eef3ce6ac00c3bb6eee7e7cf8034723b7565',
    },
    {
      file: 'vae/diffusion_pytorch_model.safetensors',
      bytes: 167335590,
      sha256: 'ce4b137acad050c9072769cfb02fdc6ecb8dc0957586db5f6fab71d18103ccc1',
    },
  ],
  'seethrough-l2d-sam-iter2': [
    { file: 'checkpoint-18000.pt', bytes: 1294766917, sha256: 'dda82b916f6c340bc5a6c3a077ff1214f9906906abe3707b1076d55b508f253f' },
  ],
};

export const SEETHROUGH_MODEL_PROVENANCE = [
  {
    component: 'See-through code',
    repository: SEETHROUGH_UPSTREAM_REPOSITORY,
    revision: SEETHROUGH_UPSTREAM_REVISION,
    licenseFile: 'docs/third-party/see-through/shitagaki-lab__see-through_fc4440db7c076518e313f378e28b1504e9886a95_LICENSE',
    license: 'Apache-2.0',
    codeLicense: 'Apache-2.0 (upstream repository code; Apache-2.0 LICENSE captured)',
    weightsLicense: 'n/a (code component only; no model weights)',
    inheritedRestrictions: 'None for code; model weights have separate terms',
  },
  {
    component: 'See-through Marigold depth',
    repository: 'https://huggingface.co/layerdifforg/seethroughv0.0.1_marigold',
    revision: '4f4ffc46050b6feb764b628859968a26e76e6b6a',
    licenseFile: 'docs/third-party/see-through/layerdifforg__seethroughv0.0.1_marigold_4f4ffc46050b6feb764b628859968a26e76e6b6a_LICENSE',
    noticeFile: 'docs/third-party/see-through/layerdifforg__seethroughv0.0.1_marigold_4f4ffc46050b6feb764b628859968a26e76e6b6a_NOTICE',
    license: 'OpenRAIL++-M (inherited); Apache-2.0 for See-through contribution',
    codeLicense: "Apache-2.0 (See-through authors' contribution)",
    weightsLicense: 'OpenRAIL++-M inherited: Marigold Depth v1.1 OpenRAIL++-M + Stable Diffusion 2 CreativeML Open RAIL++-M (Attachment A)',
    inheritedRestrictions:
      'Marigold Depth v1.1 OpenRAIL++-M; Stable Diffusion 2 CreativeML Open RAIL++-M Attachment A use-based restrictions',
  },
  {
    component: 'See-through Marigold depth NF4',
    repository: 'https://huggingface.co/24yearsold/seethroughv0.0.1_marigold_nf4',
    revision: 'e53b344b5aa5beec7c141bd5601decaaff0898c9',
    licenseFile: 'docs/third-party/see-through/24yearsold__seethroughv0.0.1_marigold_nf4_e53b344b5aa5beec7c141bd5601decaaff0898c9_LICENSE',
    noticeFile: 'docs/third-party/see-through/24yearsold__seethroughv0.0.1_marigold_nf4_e53b344b5aa5beec7c141bd5601decaaff0898c9_NOTICE',
    license: 'OpenRAIL++-M (inherited); Apache-2.0 for See-through contribution',
    codeLicense: "Apache-2.0 (See-through authors' contribution)",
    weightsLicense:
      'OpenRAIL++-M inherited: Marigold Depth v1.1 OpenRAIL++-M + Stable Diffusion 2 CreativeML Open RAIL++-M (Attachment A); NF4 derivative',
    inheritedRestrictions:
      'Marigold Depth v1.1 OpenRAIL++-M; Stable Diffusion 2 CreativeML Open RAIL++-M Attachment A; NF4 derivative of layerdifforg/seethroughv0.0.1_marigold',
  },
  {
    component: 'LayerDiff 3D',
    repository: 'https://huggingface.co/layerdifforg/seethroughv0.0.2_layerdiff3d',
    revision: '4477e6ce529bc6a141732e1a55a4932176db3b89',
    licenseFile: 'docs/third-party/see-through/layerdifforg__seethroughv0.0.2_layerdiff3d_4477e6ce529bc6a141732e1a55a4932176db3b89_LICENSE',
    noticeFile: 'docs/third-party/see-through/layerdifforg__seethroughv0.0.2_layerdiff3d_4477e6ce529bc6a141732e1a55a4932176db3b89_NOTICE',
    license: 'CreativeML Open RAIL++-M / Open RAIL-M (inherited); Apache-2.0 for See-through contribution',
    codeLicense: "Apache-2.0 (See-through authors' contribution)",
    weightsLicense:
      'Animagine XL 4.0 / SDXL 1.0 CreativeML Open RAIL++-M + LayerDiffuse CreativeML Open RAIL-M + SDXL-VAE-FP16-Fix MIT (inherited)',
    inheritedRestrictions:
      'Animagine XL 4.0 / Stable Diffusion XL 1.0 CreativeML Open RAIL++-M; LayerDiffuse CreativeML Open RAIL-M; SDXL-VAE-FP16-Fix MIT',
  },
  {
    component: 'LayerDiff 3D NF4',
    repository: 'https://huggingface.co/24yearsold/seethroughv0.0.2_layerdiff3d_nf4',
    revision: '96f9311ff449dc86cfaba101ce4dfb4fd4958b80',
    licenseFile:
      'docs/third-party/see-through/24yearsold__seethroughv0.0.2_layerdiff3d_nf4_96f9311ff449dc86cfaba101ce4dfb4fd4958b80_LICENSE',
    noticeFile: 'docs/third-party/see-through/24yearsold__seethroughv0.0.2_layerdiff3d_nf4_96f9311ff449dc86cfaba101ce4dfb4fd4958b80_NOTICE',
    license: 'CreativeML Open RAIL++-M / Open RAIL-M (inherited); Apache-2.0 for See-through contribution',
    codeLicense: "Apache-2.0 (See-through authors' contribution)",
    weightsLicense:
      'Animagine XL 4.0 / SDXL 1.0 CreativeML Open RAIL++-M + LayerDiffuse CreativeML Open RAIL-M + SDXL-VAE-FP16-Fix MIT (inherited); NF4 derivative',
    inheritedRestrictions:
      'Animagine XL 4.0 / SDXL 1.0 Open RAIL++-M; LayerDiffuse Open RAIL-M; SDXL-VAE-FP16-Fix MIT; NF4 derivative of layerdifforg/seethroughv0.0.2_layerdiff3d',
  },
  {
    component: 'Body-part parser (l2d_sam_iter2)',
    repository: 'https://huggingface.co/24yearsold/l2d_sam_iter2',
    revision: '0b0608310fb7a89e32ecd7397147a249540cf1e7',
    licenseFile: 'docs/third-party/see-through/24yearsold__l2d_sam_iter2_0b0608310fb7a89e32ecd7397147a249540cf1e7_LICENSE',
    noticeFile: 'docs/third-party/see-through/24yearsold__l2d_sam_iter2_0b0608310fb7a89e32ecd7397147a249540cf1e7_NOTICE',
    license: 'Apache-2.0',
    codeLicense: 'Apache-2.0',
    weightsLicense: 'Apache-2.0 (SAM-HQ / SAM base; retain LICENSE/NOTICE)',
    inheritedRestrictions: 'SAM-HQ / SAM Apache-2.0; model notice requires retention',
  },
] as const;
