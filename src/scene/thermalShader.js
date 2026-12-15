import * as THREE from 'three';

/**
 * Custom GLSL Thermal Control Field Shader (GPU DataTexture Edition)
 * Uses hardware-filtered 8x8 DataTextures for zero-overhead bilinear thermal flow
 * and crisp per-square tactical states, plus fast liquid-caustic interference waves.
 */

const vertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  precision mediump float;

  varying vec2 vUv;

  uniform float uTime;
  uniform sampler2D uThermalTex;  // LinearFilter 8x8: R=thermal(0..1 -> -1..1), G=contention(0..1)
  uniform sampler2D uStateTex;    // NearestFilter 8x8: R=exact thermal, G=exact contention, B=state/10.0
  uniform float uHoverSquare;     // -1.0 if none, else 0..63
  uniform float uEvalSwing;       // 0..1 decaying surge on major eval swings
  uniform float uEvalBalance;     // -1..1 overall advantage
  uniform float uThermalIntensity;

  // Ultra-fast analytic liquid caustic interference (60fps even on mobile/software WebGL)
  float causticPattern(vec2 p, float t) {
    vec2 q = p * 2.15;
    float w1 = sin(q.x * 1.4 + t * 1.1 + sin(q.y * 1.3 - t * 0.8));
    float w2 = cos(q.y * 1.6 - t * 0.9 + cos(q.x * 1.5 + t * 0.7));
    float w3 = sin((q.x + q.y) * 1.15 - t * 0.65);
    float ridge = 1.0 - abs((w1 + w2 + w3) * 0.333);
    return pow(clamp(ridge, 0.0, 1.0), 3.6);
  }

  float quickGrain(vec2 p) {
    return fract(sin(dot(floor(p), vec2(127.1, 311.7))) * 43758.5453);
  }

  void main() {
    // Map PlaneGeometry UV (0..1) -> board grid (0..8)
    // vUv.x: 0..1 -> file a..h (0..7)
    // vUv.y: 1..0 -> rank 8..1 (rankIdx 0..7)
    vec2 gridUv = vec2(vUv.x, 1.0 - vUv.y);
    vec2 boardCoord = gridUv * 8.0;
    vec2 cellIdx = clamp(floor(boardCoord), 0.0, 7.0);
    vec2 cellUv = fract(boardCoord);

    float sqIdx = cellIdx.y * 8.0 + cellIdx.x;
    bool isLight = mod(cellIdx.x + cellIdx.y, 2.0) < 0.5;

    // Subtle architectural stone texture
    float grain = (quickGrain(boardCoord * 16.0) - 0.5) * 0.022;
    vec3 lightTile = vec3(0.24, 0.275, 0.33) + grain;
    vec3 darkTile  = vec3(0.068, 0.078, 0.102) + grain * 0.6;
    vec3 baseColor = isLight ? lightTile : darkTile;

    // Tile bevel & recessed grout line
    vec2 edgeDist = min(cellUv, 1.0 - cellUv);
    float minEdge = min(edgeDist.x, edgeDist.y);
    float grout = smoothstep(0.0, 0.026, minEdge);
    float bevelGlow = smoothstep(0.14, 0.022, minEdge);
    baseColor *= mix(0.42, 1.0, grout);

    // Hardware bilinear thermal field + crisp exact square state
    vec4 smoothSample = texture2D(uThermalTex, gridUv);
    vec4 exactSample  = texture2D(uStateTex, gridUv);

    float smoothThermal = smoothSample.r * 2.0 - 1.0;
    float exactThermal  = exactSample.r * 2.0 - 1.0;
    float thermal = mix(smoothThermal, exactThermal, 0.5);

    float contention = mix(smoothSample.g, exactSample.g, 0.45);
    float state = floor(exactSample.b * 10.0 + 0.5);

    // Dynamic caustic waves accelerated by eval swings
    float speed = 1.0 + uEvalSwing * 2.2;
    float c1 = causticPattern(boardCoord * 0.62, uTime * 0.85 * speed);
    float c2 = causticPattern(boardCoord * 0.92 + vec2(2.4, -1.7), -uTime * 0.62 * speed);
    float caustics = c1 * 0.65 + c2 * 0.45;

    // Eval swing radial shockwave ripple across the board
    float distCenter = length(vUv - 0.5);
    float shockwave = pow(sin(distCenter * 18.0 - uTime * 7.5) * 0.5 + 0.5, 3.0) * uEvalSwing;

    // Thermal palette: Cryo-Cyan (White control) vs Molten Ember (Black control)
    vec3 whiteCool = vec3(0.11, 0.75, 0.97);
    vec3 whiteHot  = vec3(0.72, 0.95, 1.00);
    vec3 blackCool = vec3(0.94, 0.31, 0.07);
    vec3 blackHot  = vec3(1.00, 0.72, 0.25);
    vec3 clashGold = vec3(1.00, 0.89, 0.58);

    float absT = abs(thermal);
    vec3 thermalHue = thermal >= 0.0
      ? mix(whiteCool, whiteHot, smoothstep(0.28, 0.92, absT))
      : mix(blackCool, blackHot, smoothstep(0.28, 0.92, absT));

    float intensity = uThermalIntensity * (0.88 + uEvalSwing * 0.55);
    float fillMask = pow(absT, 1.1) * (0.28 + 0.48 * caustics);
    float edgeEnergy = pow(absT, 0.95) * bevelGlow * (0.44 + 0.52 * caustics);

    vec3 color = baseColor;
    color += thermalHue * (fillMask + edgeEnergy) * intensity;

    // Contested battlefront golden caustic shimmer
    float clashEnergy = pow(contention, 1.4) * caustics * (0.6 + 0.4 * sin(uTime * 3.0 + distCenter * 8.0));
    color += clashGold * clashEnergy * 0.48 * intensity;

    // Global eval-swing surge
    vec3 swingHue = uEvalBalance >= 0.0 ? whiteCool : blackCool;
    color += swingHue * shockwave * (0.24 + 0.35 * caustics);

    // --- TACTICAL SQUARE STATES ---
    float distSqCenter = length(cellUv - 0.5);

    if (abs(state - 4.0) < 0.25) {
      vec3 lastCol = vec3(0.96, 0.81, 0.40);
      color = mix(color, lastCol, 0.16 + bevelGlow * 0.24);
    } else if (abs(state - 1.0) < 0.25) {
      float frame = smoothstep(0.11, 0.035, minEdge) * grout;
      vec3 selCol = vec3(0.50, 0.93, 1.0);
      color = mix(color, selCol, 0.22);
      color += selCol * frame * 0.85;
    } else if (abs(state - 2.0) < 0.25) {
      float pulse = 0.86 + 0.14 * sin(uTime * 4.0);
      float dotMask = smoothstep(0.16, 0.11, distSqCenter);
      color += vec3(0.55, 0.90, 1.0) * (dotMask * 0.42) * pulse;
    } else if (abs(state - 3.0) < 0.25) {
      float pulse = 0.80 + 0.20 * sin(uTime * 5.8);
      float corner = step(0.28, max(abs(cellUv.x - 0.5), abs(cellUv.y - 0.5)));
      float ring = smoothstep(0.45, 0.39, distSqCenter) - smoothstep(0.36, 0.30, distSqCenter);
      color += vec3(0.98, 0.18, 0.20) * (ring * 0.92 + bevelGlow * corner * 0.50) * pulse;
    } else if (abs(state - 5.0) < 0.25) {
      float pulse = 0.62 + 0.38 * sin(uTime * 8.5);
      float alertRadial = smoothstep(0.55, 0.12, distSqCenter);
      vec3 checkCol = vec3(1.0, 0.12, 0.14);
      color = mix(color, checkCol, alertRadial * 0.58 * pulse);
      color += checkCol * bevelGlow * 0.8 * pulse;
    } else if (abs(state - 6.0) < 0.25) {
      float pulse = 0.78 + 0.22 * sin(uTime * 5.2);
      float frame = smoothstep(0.13, 0.035, minEdge) * grout;
      vec3 hintFromCol = vec3(0.20, 0.95, 0.66);
      color = mix(color, hintFromCol, 0.24 * pulse);
      color += hintFromCol * frame * 0.95 * pulse;
    } else if (abs(state - 7.0) < 0.25) {
      float pulse = 0.76 + 0.24 * sin(uTime * 5.8);
      float frame = smoothstep(0.13, 0.035, minEdge) * grout;
      float ring = smoothstep(0.36, 0.29, distSqCenter) - smoothstep(0.26, 0.20, distSqCenter);
      vec3 hintToCol = vec3(0.22, 0.98, 0.72);
      color = mix(color, hintToCol, 0.26 * pulse);
      color += hintToCol * (frame * 0.9 + ring * 0.95) * pulse;
    }

    if (uHoverSquare >= 0.0 && abs(sqIdx - uHoverSquare) < 0.25) {
      color += vec3(0.85, 0.93, 1.0) * (0.08 + bevelGlow * 0.14);
    }

    float vig = 1.0 - smoothstep(0.45, 0.88, distCenter) * 0.18;
    color *= vig;

    gl_FragColor = vec4(color, 1.0);
  }
`;

export function createThermalBoardMaterial() {
  const thermalData = new Uint8Array(64 * 4);
  const stateData = new Uint8Array(64 * 4);

  // Initialize neutral thermal = 0.5 (maps to 0.0)
  for (let i = 0; i < 64; i++) {
    thermalData[i * 4 + 0] = 128;
    thermalData[i * 4 + 1] = 0;
    thermalData[i * 4 + 2] = 0;
    thermalData[i * 4 + 3] = 255;

    stateData[i * 4 + 0] = 128;
    stateData[i * 4 + 1] = 0;
    stateData[i * 4 + 2] = 0;
    stateData[i * 4 + 3] = 255;
  }

  const thermalTex = new THREE.DataTexture(thermalData, 8, 8, THREE.RGBAFormat);
  thermalTex.magFilter = THREE.LinearFilter;
  thermalTex.minFilter = THREE.LinearFilter;
  thermalTex.wrapS = THREE.ClampToEdgeWrapping;
  thermalTex.wrapT = THREE.ClampToEdgeWrapping;
  thermalTex.flipY = false;
  thermalTex.needsUpdate = true;

  const stateTex = new THREE.DataTexture(stateData, 8, 8, THREE.RGBAFormat);
  stateTex.magFilter = THREE.NearestFilter;
  stateTex.minFilter = THREE.NearestFilter;
  stateTex.wrapS = THREE.ClampToEdgeWrapping;
  stateTex.wrapT = THREE.ClampToEdgeWrapping;
  stateTex.flipY = false;
  stateTex.needsUpdate = true;

  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uThermalTex: { value: thermalTex },
      uStateTex: { value: stateTex },
      uHoverSquare: { value: -1.0 },
      uEvalSwing: { value: 0.0 },
      uEvalBalance: { value: 0.0 },
      uThermalIntensity: { value: 1.0 },
    },
  });

  material.userData = { thermalData, stateData, thermalTex, stateTex };
  return material;
}
