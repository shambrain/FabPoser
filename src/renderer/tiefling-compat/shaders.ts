// Adapted from Tiefling (https://github.com/combatwombat/tiefling, MIT,
// Copyright (c) 2024 Robert Gerlach), revision
// 90095524e6f7b7b806e67a7379054c66d1b64a44, site/public/js/tiefling/tiefling.js
// (ShaderMaterial vertex/fragment source). Modifications: explicit uniforms,
// finite guards, straight-alpha RGBA passthrough and a shader-mode uniform:
//   uShaderMode = 0 -> tiefling-compat: upstream rotate-only displacement with
//                      the upstream fixed 0.02 edge band (parity path).
//   uShaderMode = 1 -> enhanced: FabPoser Strafe <-> Rotate blend with a
//                      user-widenable edge-preservation band.

export const TIEFLING_VERTEX_SHADER = /* glsl */ `
  uniform vec2 uMouseDelta;
  uniform float uFocusDepth;
  uniform float uCameraMovement;
  uniform float uSensitivity;
  uniform float uMeshDepth;
  uniform float uEdgePreservation;
  uniform float uShaderMode;

  attribute float depth;

  varying vec2 vUv;
  varying float vDepth;

  void main() {
    vUv = uv;
    vDepth = depth;
    vec3 pos = position;

    float cameraMovement = clamp(uCameraMovement, 0.0, 0.5);
    float focusDepth = clamp(uFocusDepth, 0.0, 1.0);
    float meshDepth = max(uMeshDepth, 0.001);
    float sensitivity = clamp(uSensitivity, 0.0, 10.0);
    float actualDepth = clamp(depth, 0.0, 1.0) * meshDepth;
    float focus = focusDepth * meshDepth;
    float delta = actualDepth - focus;
    float compat = 1.0 - step(0.5, uShaderMode);
    float balance = clamp(cameraMovement / 0.5, 0.0, 1.0);

    // Rotate: upstream focus-relative pivot displacement (identical in both modes).
    vec2 rotateDisp = uMouseDelta * sensitivity * (1.0 - cameraMovement) * delta * vec2(-1.0, 1.0);
    // Strafe: enhanced-mode horizontal depth-plane slide with a small vertical component.
    vec2 strafeDisp = vec2(uMouseDelta.x, uMouseDelta.y * 0.15) * sensitivity * delta * 1.2;
    vec2 disp = compat > 0.5 ? rotateDisp : mix(strafeDisp, rotateDisp, balance);

    float e = clamp(uEdgePreservation, 0.0, 1.0);
    float edgeWidth = mix(0.001 + 0.25 * e, 0.02, compat);
    vec2 edgeVec = smoothstep(vec2(0.0), vec2(edgeWidth), vUv) *
                   smoothstep(vec2(0.0), vec2(edgeWidth), vec2(1.0) - vUv);
    float rawEdge = edgeVec.x * edgeVec.y;
    float enhancedEdge = e <= 0.0001 ? 1.0 : rawEdge;
    float edgeFactor = compat > 0.5 ? rawEdge : enhancedEdge;

    pos.xy += disp * edgeFactor;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

export const TIEFLING_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D map;
  varying vec2 vUv;
  varying float vDepth;

  void main() {
    // Straight (un-premultiplied) RGBA passthrough: preserves source alpha
    // and keeps colors identical to the source pixels at zero displacement.
    vec4 texel = texture2D(map, vUv);
    gl_FragColor = texel;
  }
`;
