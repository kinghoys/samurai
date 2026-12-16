import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Two-pass separable tilt-shift blur shader (horizontal then vertical)
 * giving the crisp miniature diorama depth-of-field look around the center band.
 */
const TiltShiftBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    uBlurStrength: { value: 1.0 },
    uFocusY: { value: 0.48 },
    uFocusBand: { value: 0.16 },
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
    uniform float uFocusY;
    uniform float uFocusBand;
    uniform vec2 uResolution;
    uniform vec2 uDirection;
    varying vec2 vUv;

    void main() {
      float dist = abs(vUv.y - uFocusY);
      float blurFactor = smoothstep(uFocusBand, uFocusBand + 0.36, dist) * uBlurStrength;

      if (blurFactor <= 0.002) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }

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

      gl_FragColor = sum;
    }
  `,
};

export function createTiltShiftPipeline(renderer, scene, camera) {
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const hPass = new ShaderPass(TiltShiftBlurShader);
  hPass.uniforms.uDirection.value.set(1, 0);
  composer.addPass(hPass);

  const vPass = new ShaderPass(TiltShiftBlurShader);
  vPass.uniforms.uDirection.value.set(0, 1);
  composer.addPass(vPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  function setSize(width, height, pixelRatio = 1) {
    composer.setPixelRatio(pixelRatio);
    composer.setSize(width, height);
    hPass.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
    vPass.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
  }

  function setEnabled(enabled) {
    hPass.enabled = enabled;
    vPass.enabled = enabled;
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

  return { composer, setSize, setEnabled, setFocusClarity };
}
