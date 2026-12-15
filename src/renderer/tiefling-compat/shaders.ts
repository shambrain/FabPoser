// Adapted from Tiefling (https://github.com/combatwombat/tiefling, MIT,
// Copyright (c) 2024 Robert Gerlach), revision
// 90095524e6f7b7b806e67a7379054c66d1b64a44, site/public/js/tiefling/tiefling.js
// (ShaderMaterial vertex/fragment source). Modifications: explicit uniforms,
// Strafe <-> Rotate blend from Camera Movement, documented edge widening,
// finite guards, alpha-preserving straight RGBA passthrough (no color-space
// conversion, matching the source pixels exactly at zero displacement).

export const TIEFLING_VERTEX_SHADER = /* glsl */ `
  uniform vec2 uMouseDelta;
  uniform float uFocusDepth;
  uniform float uCameraMovement;
  uniform float uSensitivity;
  uniform float uMeshDepth;
  uniform float uEdgePreservation;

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
    float balance = clamp(cameraMovement / 0.5, 0.0, 1.0);

    // Rotate: upstream focus-relative pivot displacement.
    vec2 rotateDisp = uMouseDelta * sensitivity * (1.0 - cameraMovement) * delta * vec2(-1.0, 1.0);
    // Strafe: horizontal depth-plane slide with a small vertical component.
    vec2 strafeDisp = vec2(uMouseDelta.x, uMouseDelta.y * 0.15) * sensitivity * delta * 1.2;
    vec2 disp = mix(strafeDisp, rotateDisp, balance);

    // Edge preservation: damp displacement toward the image borders.
    float e = clamp(uEdgePreservation, 0.0, 1.0);
    float edgeWidth = 0.001 + 0.25 * e;
    vec2 edgeVec = smoothstep(vec2(0.0), vec2(edgeWidth), vUv) *
                   smoothstep(vec2(0.0), vec2(edgeWidth), vec2(1.0) - vUv);
    float edgeFactor = e <= 0.0001 ? 1.0 : edgeVec.x * edgeVec.y;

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
