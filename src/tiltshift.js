import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Two-pass separable tilt-shift blur + Sumi-e Living Ink & Selective-Color shader
 * (crisp brush outlines, high-contrast rice-paper tones, vivid vermilion/cyan/gold accents).
 */
const TiltShiftBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    uBlurStrength: { value: 1.0 },
    uBlurActive: { value: 1.0 },
    uFocusY: { value: 0.48 },
    uFocusBand: { value: 0.16 },
    uInkAmount: { value: 0.0 },
    uApplyInk: { value: 0.0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uDirection: { value: new THREE.Vector2(1, 0) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uBlurStrength;
    uniform float uBlurActive;
    uniform float uFocusY;
    uniform float uFocusBand;
    uniform float uInkAmount;
    uniform float uApplyInk;
    uniform vec2 uResolution;
    uniform vec2 uDirection;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.299, 0.587, 0.114));
    }

    void main() {
      float dist = abs(vUv.y - uFocusY);
      float blurFactor = smoothstep(uFocusBand, uFocusBand + 0.36, dist) * uBlurStrength * uBlurActive;

      vec4 col;
      if (blurFactor <= 0.002) {
        col = texture2D(tDiffuse, vUv);
      } else {
        vec2 texel = (uDirection / uResolution) * (blurFactor * 3.8);
        vec4 sum = vec4(0.0);
        sum += texture2D(tDiffuse, vUv - 4.0 * texel) * 0.051;
        sum += texture2D(tDiffuse, vUv - 3.0 * texel) * 0.0918;
        sum += texture2D(tDiffuse, vUv - 2.0 * texel) * 0.12245;
        sum += texture2D(tDiffuse, vUv - 1.0 * texel) * 0.1531;
        sum += texture2D(tDiffuse, vUv) * 0.1633;
        sum += texture2D(tDiffuse, vUv + 1.0 * texel) * 0.1531;
        sum += texture2D(tDiffuse, vUv + 2.0 * texel) * 0.12245;
        sum += texture2D(tDiffuse, vUv + 3.0 * texel) * 0.0918;
        sum += texture2D(tDiffuse, vUv + 4.0 * texel) * 0.051;
        col = sum;
      }

      if (uApplyInk > 0.5 && uInkAmount > 0.01) {
        vec2 px = 1.25 / uResolution;
        float lC = luma(col.rgb);
        float lL = luma(texture2D(tDiffuse, vUv - vec2(px.x, 0.0)).rgb);
        float lR = luma(texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb);
        float lU = luma(texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb);
        float lD = luma(texture2D(tDiffuse, vUv - vec2(0.0, px.y)).rgb);
        float edge = smoothstep(0.075, 0.28, abs(lL - lR) + abs(lU - lD));

        // Preserve & boost crimson/vermilion (torii, banners, alerts) and bright cyan/gold energy
        float crimson = smoothstep(0.05, 0.24, col.r - max(col.g, col.b) * 0.85);
        float energy = smoothstep(0.14, 0.40, max(col.b, col.g) - col.r * 0.72);
        float keepColor = clamp(crimson * 1.15 + energy * 0.85, 0.0, 1.0);

        float tone = smoothstep(0.02, 0.95, lC);
        vec3 inkPaper = vec3(tone * 1.04, tone * 1.01, tone * 0.96);
        vec3 styled = mix(col.rgb, inkPaper, uInkAmount * 0.42 * (1.0 - keepColor));
        styled = mix(styled, col.rgb * vec3(1.16, 1.04, 1.0), crimson * uInkAmount * 0.45);
        styled = mix(styled, vec3(0.05, 0.065, 0.09), edge * 0.68 * uInkAmount);

        float vig = smoothstep(0.42, 0.96, length(vUv - 0.5));
        styled *= 1.0 - vig * 0.10 * uInkAmount;
        col.rgb = styled;
      }

      gl_FragColor = col;
    }
  `,
};

export function createTiltShiftPipeline(renderer, scene, camera) {
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const hPass = new ShaderPass(TiltShiftBlurShader);
  hPass.uniforms.uDirection.value.set(1, 0);
  hPass.uniforms.uApplyInk.value = 0.0;
  composer.addPass(hPass);

  const vPass = new ShaderPass(TiltShiftBlurShader);
  vPass.uniforms.uDirection.value.set(0, 1);
  vPass.uniforms.uApplyInk.value = 1.0;
  composer.addPass(vPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  let tiltEnabled = true;
  let inkAmount = 0.0;

  function syncPassFlags() {
    const blurOn = tiltEnabled ? 1.0 : 0.0;
    hPass.uniforms.uBlurActive.value = blurOn;
    vPass.uniforms.uBlurActive.value = blurOn;
    hPass.enabled = tiltEnabled;
    vPass.enabled = tiltEnabled || inkAmount > 0.01;
  }

  function setSize(width, height, pixelRatio = 1) {
    composer.setPixelRatio(pixelRatio);
    composer.setSize(width, height);
    hPass.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
    vPass.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
  }

  function setEnabled(enabled) {
    tiltEnabled = !!enabled;
    syncPassFlags();
  }

  function setInkAmount(amount = 0) {
    inkAmount = Math.max(0, Math.min(1, amount));
    vPass.uniforms.uInkAmount.value = inkAmount;
    syncPassFlags();
  }

  function setFocusClarity(clarity = 0) {
    const c = Math.max(0, Math.min(1, clarity));
    const blur = 1 - c * 0.96;
    const band = 0.16 + c * 0.30;
    hPass.uniforms.uBlurStrength.value = blur;
    vPass.uniforms.uBlurStrength.value = blur;
    hPass.uniforms.uFocusBand.value = band;
    vPass.uniforms.uFocusBand.value = band;
  }

  function render() {
    if (!tiltEnabled && inkAmount <= 0.01) {
      renderer.render(scene, camera);
      return;
    }
    composer.render();
  }

  return { composer, render, setSize, setEnabled, setInkAmount, setFocusClarity };
}
