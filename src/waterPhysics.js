import * as THREE from 'three';

/**
 * Deterministic 4-layer directional wave height & gradient matching GPU vertex shader
 * so CPU character buoyancy, floating hull probes, and visual wave vertices stay 100% locked.
 */
export const WATER_WAVES = [
  { dx: 0.86, dz: 0.51, amp: 0.052, omega: 0.55, phi: 1.45 },
  { dx: -0.42, dz: 0.91, amp: 0.036, omega: 0.92, phi: 2.15 },
  { dx: 0.68, dz: -0.73, amp: 0.022, omega: 1.48, phi: 2.95 },
  { dx: -0.94, dz: -0.34, amp: 0.014, omega: 2.15, phi: 3.65 },
];

export function sampleWaterWaveHeight(x, z, t = 0) {
  let h = 0;
  for (let i = 0; i < WATER_WAVES.length; i++) {
    const w = WATER_WAVES[i];
    h += w.amp * Math.sin((w.dx * x + w.dz * z) * w.omega + t * w.phi);
  }
  return h;
}

export function sampleWaterWaveNormal(x, z, t = 0, out = new THREE.Vector3()) {
  let dHdx = 0;
  let dHdz = 0;
  for (let i = 0; i < WATER_WAVES.length; i++) {
    const w = WATER_WAVES[i];
    const phase = (w.dx * x + w.dz * z) * w.omega + t * w.phi;
    const c = w.amp * w.omega * Math.cos(phase);
    dHdx += c * w.dx;
    dHdz += c * w.dz;
  }
  return out.set(-dHdx, 1.0, -dHdz).normalize();
}

export const WATER_WAVE_GLSL_COMMON = `
float evalWaterWave(vec2 xz, float t) {
  float h = 0.0;
  h += 0.052 * sin(dot(vec2(0.86, 0.51), xz) * 0.55 + t * 1.45);
  h += 0.036 * sin(dot(vec2(-0.42, 0.91), xz) * 0.92 + t * 2.15);
  h += 0.022 * sin(dot(vec2(0.68, -0.73), xz) * 1.48 + t * 2.95);
  h += 0.014 * sin(dot(vec2(-0.94, -0.34), xz) * 2.15 + t * 3.65);
  return h;
}
vec3 evalWaterWaveNormal(vec2 xz, float t) {
  float dx = 0.0;
  float dz = 0.0;
  float c0 = 0.052 * 0.55 * cos(dot(vec2(0.86, 0.51), xz) * 0.55 + t * 1.45);
  dx += c0 * 0.86; dz += c0 * 0.51;
  float c1 = 0.036 * 0.92 * cos(dot(vec2(-0.42, 0.91), xz) * 0.92 + t * 2.15);
  dx += c1 * -0.42; dz += c1 * 0.91;
  float c2 = 0.022 * 1.48 * cos(dot(vec2(0.68, -0.73), xz) * 1.48 + t * 2.95);
  dx += c2 * 0.68; dz += c2 * -0.73;
  float c3 = 0.014 * 2.15 * cos(dot(vec2(-0.94, -0.34), xz) * 2.15 + t * 3.65);
  dx += c3 * -0.94; dz += c3 * -0.34;
  return normalize(vec3(-dx, 1.0, -dz));
}
`;

/**
 * Multi-point 4-probe hull buoyancy & viscous water drag simulator for floating boats,
 * wooden supply rafts, and harbor barrels riding on live Gerstner/sine swells.
 */
export function createFloatingBodiesManager(onWaterSplash = null) {
  const bodies = [];

  function registerBody({
    mesh,
    baseY = 0.04,
    x,
    z,
    yaw = 0,
    halfW = 0.8,
    halfL = 1.6,
    probeRadius = 0.24,
    buoyancyStrength = 26.0,
    gravity = 15.0,
    linearDamp = 0.92,
    angularDamp = 0.93,
    splashThreshold = 0.65,
    deckCollider = null,
    deckBaseMinY = 0,
    deckBaseMaxY = 0.22,
    extraColliders = null,
  }) {
    const probes = [
      [-halfW, -halfL],
      [halfW, -halfL],
      [-halfW, halfL],
      [halfW, halfL],
    ];
    const body = {
      mesh,
      baseY,
      x,
      y: baseY,
      z,
      yaw,
      vy: 0,
      pitch: 0,
      roll: 0,
      pitchVel: 0,
      rollVel: 0,
      halfW,
      halfL,
      probeRadius,
      buoyancyStrength,
      gravity,
      linearDamp,
      angularDamp,
      splashThreshold,
      probes,
      wasSubmerged: false,
      splashCooldown: 0,
      deckCollider,
      deckBaseMinY,
      deckBaseMaxY,
      extraColliders,
    };
    mesh.position.set(x, baseY, z);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.set(0, yaw, 0);
    bodies.push(body);
    return body;
  }

  function step(dt, waterTime) {
    const stepDt = Math.min(dt, 0.033);
    const scale60 = stepDt * 60.0;
    const cosY = [];
    const sinY = [];

    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (!b.mesh || !b.mesh.visible) continue;
      if (b.splashCooldown > 0) b.splashCooldown = Math.max(0, b.splashCooldown - stepDt);

      const cYaw = Math.cos(b.yaw);
      const sYaw = Math.sin(b.yaw);
      cosY[i] = cYaw;
      sinY[i] = sYaw;

      let totalUp = 0;
      let pitchTorque = 0;
      let rollTorque = 0;
      let submergedCount = 0;

      for (let p = 0; p < 4; p++) {
        const lx = b.probes[p][0];
        const lz = b.probes[p][1];
        const wx = b.x + lx * cYaw + lz * sYaw;
        const wz = b.z - lx * sYaw + lz * cYaw;
        const wy = b.y + lz * b.pitch - lx * b.roll;

        const surfY = b.baseY + sampleWaterWaveHeight(wx, wz, waterTime);
        const depth = surfY - wy;
        if (depth > 0) {
          submergedCount++;
          const ratio = Math.min(1.0, depth / b.probeRadius);
          const f = ratio * b.buoyancyStrength;
          totalUp += f * 0.25;
          pitchTorque += (lz / Math.max(0.25, b.halfL)) * f * 0.42;
          rollTorque -= (lx / Math.max(0.25, b.halfW)) * f * 0.42;
        }
      }

      if (submergedCount > 0 && !b.wasSubmerged && b.vy < -b.splashThreshold && b.splashCooldown <= 0) {
        onWaterSplash?.(b.x, b.baseY + sampleWaterWaveHeight(b.x, b.z, waterTime), b.z, Math.min(1.3, Math.abs(b.vy) * 0.45));
        b.splashCooldown = 0.45;
      }
      b.wasSubmerged = submergedCount > 0;

      b.vy += (totalUp - b.gravity) * stepDt;
      b.pitchVel += pitchTorque * stepDt;
      b.rollVel += rollTorque * stepDt;

      // Restoring stiffness so hull never drifts into extreme angles
      b.pitchVel -= b.pitch * 4.5 * stepDt;
      b.rollVel -= b.roll * 4.5 * stepDt;

      if (submergedCount > 0) {
        const lDamp = Math.pow(b.linearDamp, scale60);
        const aDamp = Math.pow(b.angularDamp, scale60);
        b.vy *= lDamp;
        b.pitchVel *= aDamp;
        b.rollVel *= aDamp;
      }

      b.y += b.vy * stepDt;
      b.pitch = Math.max(-0.24, Math.min(0.24, b.pitch + b.pitchVel * stepDt));
      b.roll = Math.max(-0.24, Math.min(0.24, b.roll + b.rollVel * stepDt));

      b.mesh.position.set(b.x, b.y, b.z);
      b.mesh.rotation.set(b.pitch, b.yaw, b.roll);

      if (b.deckCollider) {
        const dy = b.y - b.baseY;
        b.deckCollider.minY = b.deckBaseMinY + dy;
        b.deckCollider.maxY = b.deckBaseMaxY + dy;
      }
      if (b.extraColliders) {
        const dy = b.y - b.baseY;
        for (let ei = 0; ei < b.extraColliders.length; ei++) {
          const ec = b.extraColliders[ei];
          ec.box.minY = ec.baseMinY + dy;
          ec.box.maxY = ec.baseMaxY + dy;
        }
      }
    }
  }

  return { bodies, registerBody, step };
}
