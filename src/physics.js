/**
 * Fixed-timestep 3D parkour & wall-combat character controller (60 Hz tick).
 * Supports running, jumping, Dash (ground & multi-air by weapon),
 * Wall-Running, 90-degree Corner-Wrap Dashes, Head-on Wall-Steps,
 * Dead Hang / One-Hand Sword Hang, Shimmy, Pull-Up Climb, and Opposite Wall-Kicks.
 */

import { sampleWaterWaveHeight } from './waterPhysics.js';
import {
  resolvePlayerTrimeshWalls,
  queryTrimeshSupport,
  trimeshContainsPoint,
} from './meshCollider.js';

export const TICK_RATE = 60;
export const FIXED_DT = 1 / TICK_RATE;

export const PHYSICS_CONFIG = {
  radius: 0.34,
  height: 1.72,
  crouchHeight: 1.05,
  proneHeight: 0.46,
  walkSpeed: 7.8,
  sprintSpeed: 10.6,
  crouchSpeed: 4.5,
  proneSpeed: 2.3,
  groundAccel: 72.0,
  groundDecel: 88.0,
  airAccel: 38.0,
  airDrag: 18.0,
  jumpVelocity: 17.0,
  riseGravity: 46.0,
  fallGravity: 76.0,
  apexThreshold: 3.4,
  apexHangFactor: 0.52,
  jumpCutMultiplier: 0.48,
  maxFallSpeed: 34.0,
  coyoteTicks: 7,
  bufferTicks: 8,
  stepHeight: 0.42,
  hangHandOffset: 1.64,
  hangWallOffset: 0.21,
  wallRunOffset: 0.38,
  shimmySpeed: 2.8,
  climbDuration: 0.46,
};

const SKIN = 1e-4;

export function rampHeightAt(ramp, x, z) {
  const tRaw =
    ramp.axis === 'x'
      ? ramp.dir > 0
        ? (x - ramp.minX) / (ramp.maxX - ramp.minX)
        : (ramp.maxX - x) / (ramp.maxX - ramp.minX)
      : ramp.dir > 0
        ? (z - ramp.minZ) / (ramp.maxZ - ramp.minZ)
        : (ramp.maxZ - z) / (ramp.maxZ - ramp.minZ);
  const t = Math.max(0, Math.min(1, tRaw));
  return ramp.yStart + (ramp.yEnd - ramp.yStart) * t;
}

function overlapsXZ(x, z, r, c) {
  return x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ;
}

const nearbyColliders = [];
function gatherNearbyColliders(x, z, colliders, pad = 8.5) {
  if (colliders.spatialGrid) {
    return colliders.spatialGrid.query(x - pad, z - pad, x + pad, z + pad, nearbyColliders);
  }
  nearbyColliders.length = 0;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.maxX >= x - pad && c.minX <= x + pad && c.maxZ >= z - pad && c.minZ <= z + pad) {
      nearbyColliders.push(c);
    }
  }
  return nearbyColliders;
}

export function createPlayerState(spawn = { x: -14, y: 0, z: 16, yaw: Math.PI * 0.5 }) {
  return {
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    prevX: spawn.x,
    prevY: spawn.y,
    prevZ: spawn.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: spawn.yaw,
    grounded: true,
    stance: 'stand', // 'stand' | 'crouch' | 'prone'
    inWater: false,
    swimming: false,
    waterSurfaceY: 0,
    waterSplashTimer: 0,
    tick: 0,
    lastGroundTick: 0,
    lastPressTick: -10000,
    mode: 'normal', // 'normal' | 'hang' | 'climb' | 'wallrun'
    regrabCooldown: 0,
    wallRunCooldown: 0,
    wallJumpLock: 0,
    wallStepUsed: false,
    airSlashStallLeft: 2,
    dashTimer: 0,
    dashCooldown: 0,
    airDashesLeft: 1,
    dashDirX: 0,
    dashDirZ: 1,
    hang: null,
    climb: null,
    wallrun: null,
  };
}

export function applyAirSlashStall(state) {
  if (state.grounded || state.mode !== 'normal') return;
  if (state.airSlashStallLeft > 0) {
    state.airSlashStallLeft -= 1;
    state.vy = Math.max(state.vy, 2.6);
  }
}

export function refreshAirCombat(state, weapon) {
  state.airDashesLeft = weapon?.maxAirDashes ?? 1;
  state.airSlashStallLeft = 2;
  state.wallStepUsed = false;
  if (!state.grounded && state.mode === 'normal') {
    state.vy = Math.max(state.vy, 7.5); // subtle enemy-step bounce
  }
}

export function stepPlayer(state, input, allColliders, events, weapon = null, waterZones = [], waterTime = 0) {
  const colliders = gatherNearbyColliders(state.x, state.z, allColliders, 8.5);
  const cfg = PHYSICS_CONFIG;
  const r = cfg.radius;
  const h =
    state.mode === 'normal'
      ? state.stance === 'prone'
        ? cfg.proneHeight
        : state.stance === 'crouch'
          ? cfg.crouchHeight
          : cfg.height
      : cfg.height;
  const maxAirDashes = weapon?.maxAirDashes ?? 1;
  const wallRunBaseSpeed = weapon?.wallRunSpeed ?? 12.0;
  const canCornerWrap = weapon?.canCornerWrap ?? true;

  state.prevX = state.x;
  state.prevY = state.y;
  state.prevZ = state.z;
  state.tick += 1;

  if (state.regrabCooldown > 0) state.regrabCooldown = Math.max(0, state.regrabCooldown - FIXED_DT);
  if (state.wallRunCooldown > 0) state.wallRunCooldown = Math.max(0, state.wallRunCooldown - FIXED_DT);
  if (state.wallJumpLock > 0) state.wallJumpLock = Math.max(0, state.wallJumpLock - FIXED_DT);
  if (state.dashCooldown > 0) state.dashCooldown = Math.max(0, state.dashCooldown - FIXED_DT);
  if (state.waterSplashTimer > 0) state.waterSplashTimer = Math.max(0, state.waterSplashTimer - FIXED_DT);

  // Sample physical water zones (deep basins allow chest-deep buoyancy, swimming & diving)
  const wasInWater = !!state.inWater;
  let activeWater = null;
  if (state.mode === 'normal' && waterZones && waterZones.length) {
    for (let i = 0; i < waterZones.length; i++) {
      const wz = waterZones[i];
      if (
        state.x >= wz.minX &&
        state.x <= wz.maxX &&
        state.z >= wz.minZ &&
        state.z <= wz.maxZ &&
        state.y <= wz.surfaceY + 0.35
      ) {
        activeWater = wz;
        break;
      }
    }
  }
  const liveSurfaceY = activeWater ? activeWater.surfaceY + sampleWaterWaveHeight(state.x, state.z, waterTime) : 0;
  const submergeDepth = activeWater ? liveSurfaceY - state.y : 0;
  state.inWater = !!activeWater && submergeDepth > 0.02;
  state.swimming = !!activeWater && submergeDepth > 0.65;
  state.waterSurfaceY = liveSurfaceY;
  if (state.inWater && !wasInWater) {
    const impact = Math.max(1.2, Math.abs(state.vy));
    if (state.vy < -2.0) state.vy *= 0.42; // fluid splash impact damping
    events.onWaterSplash?.(state.x, liveSurfaceY, state.z, Math.min(1.8, impact / 8.0));
    state.waterSplashTimer = 0.24;
  }

  // ------------------------------------------------------------------
  // MODE: CLIMB (2-phase athletic pull-up from Dead Hang / One-Hand Hang)
  // ------------------------------------------------------------------
  if (state.mode === 'climb' && state.climb) {
    const cl = state.climb;
    cl.time += FIXED_DT;
    const t = Math.min(1, cl.time / cl.duration);
    cl.progress = t;

    if (t < 0.52) {
      const p = t / 0.52;
      const ease = 1 - Math.pow(1 - p, 2);
      state.y = cl.startY + (cl.ledgeY + 0.08 - cl.startY) * ease;
      state.x = cl.startX + (cl.midX - cl.startX) * ease;
      state.z = cl.startZ + (cl.midZ - cl.startZ) * ease;
    } else {
      const p = (t - 0.52) / 0.48;
      const ease = p * p * (3 - 2 * p);
      state.y = cl.ledgeY + 0.08 * (1 - ease);
      state.x = cl.midX + (cl.endX - cl.midX) * ease;
      state.z = cl.midZ + (cl.endZ - cl.midZ) * ease;
    }

    state.vx = 0;
    state.vy = 0;
    state.vz = 0;
    state.grounded = false;

    if (t >= 1) {
      state.y = cl.ledgeY;
      state.mode = 'normal';
      state.climb = null;
      state.grounded = true;
      state.lastGroundTick = state.tick;
      state.airDashesLeft = maxAirDashes;
      state.airSlashStallLeft = 2;
      state.wallStepUsed = false;
    }
    return;
  }

  // ------------------------------------------------------------------
  // MODE: WALLRUN (Wall-running, Corner-Wrap Dash, Wall-Kick)
  // ------------------------------------------------------------------
  if (state.mode === 'wallrun' && state.wallrun) {
    const wr = state.wallrun;
    wr.time += FIXED_DT;
    if (state.dashTimer > 0) {
      state.dashTimer = Math.max(0, state.dashTimer - FIXED_DT);
    }

    // Drop off wallrun
    if (input.dropPressed || wr.time >= wr.maxTime) {
      state.mode = 'normal';
      state.wallrun = null;
      state.wallRunCooldown = 0.28;
      return;
    }

    // Wall-Kick off the wall
    if (input.jumpPressed) {
      const hasMove = Math.hypot(input.moveX, input.moveZ) > 0.1;
      let dirX = wr.nx * 0.72 + wr.tx * 0.68;
      let dirZ = wr.nz * 0.72 + wr.tz * 0.68;
      if (hasMove && input.moveX * wr.nx + input.moveZ * wr.nz > 0.25) {
        dirX = input.moveX * 0.55 + wr.nx * 0.65;
        dirZ = input.moveZ * 0.55 + wr.nz * 0.65;
      }
      const dLen = Math.hypot(dirX, dirZ) || 1;
      dirX /= dLen;
      dirZ /= dLen;

      state.vx = dirX * 12.2;
      state.vz = dirZ * 12.2;
      state.vy = 14.6;
      state.yaw = Math.atan2(dirX, dirZ);
      state.mode = 'normal';
      state.wallrun = null;
      state.wallRunCooldown = 0.20;
      state.wallJumpLock = 0.14;
      state.airDashesLeft = maxAirDashes;
      state.wallStepUsed = false;
      events.onWallKick?.(wr.nx, wr.nz);
      return;
    }

    // Dash while wall-running -> boosts along wall or primes corner-wrap!
    if (input.dashPressed && state.dashCooldown <= 0) {
      state.dashTimer = 0.20;
      state.dashCooldown = 0.44;
      wr.time = Math.max(0, wr.time - 0.45);
      events.onDash?.();
    }

    const activeSpeed = state.dashTimer > 0 ? 20.5 : wallRunBaseSpeed;
    state.vy = Math.max(-3.8, state.vy - 9.5 * FIXED_DT);

    const nextX = state.x + wr.tx * activeSpeed * FIXED_DT;
    const nextZ = state.z + wr.tz * activeSpeed * FIXED_DT;
    const nextY = state.y + state.vy * FIXED_DT;

    // Check if still within the wall box's tangent span
    const c = wr.collider;
    const onSpan =
      Math.abs(wr.nx) > 0.5
        ? nextZ >= c.minZ - 0.12 && nextZ <= c.maxZ + 0.12
        : nextX >= c.minX - 0.12 && nextX <= c.maxX + 0.12;

    if (!onSpan) {
      // Check Corner-Wrap around 90-degree outer edge of this block!
      const intoWall = input.moveX * -wr.nx + input.moveZ * -wr.nz;
      const wantsWrap =
        canCornerWrap && (state.dashTimer > 0 || input.dashPressed || intoWall > 0.2);

      if (wantsWrap) {
        const newNx = wr.tx;
        const newNz = wr.tz;
        const newTx = -wr.nx;
        const newTz = -wr.nz;

        const wrapX =
          (Math.abs(newNx) > 0.5 ? (newNx > 0 ? c.maxX : c.minX) + newNx * cfg.wallRunOffset : Math.max(c.minX + 0.15, Math.min(c.maxX - 0.15, nextX))) +
          newTx * 0.22;
        const wrapZ =
          (Math.abs(newNz) > 0.5 ? (newNz > 0 ? c.maxZ : c.minZ) + newNz * cfg.wallRunOffset : Math.max(c.minZ + 0.15, Math.min(c.maxZ - 0.15, nextZ))) +
          newTz * 0.22;

        if (isSpaceClear(wrapX, nextY, wrapZ, r * 0.85, h, colliders, c)) {
          wr.nx = newNx;
          wr.nz = newNz;
          wr.tx = newTx;
          wr.tz = newTz;
          wr.time = Math.min(wr.time, 0.35);
          state.x = wrapX;
          state.z = wrapZ;
          state.y = nextY;
          state.vx = newTx * activeSpeed;
          state.vz = newTz * activeSpeed;
          state.yaw = Math.atan2(newTx, newTz);
          events.onCornerWrap?.(wrapX, nextY + 0.9, wrapZ);
          return;
        }
      }

      // Clean exit off wall end preserving momentum
      state.vx = wr.tx * activeSpeed;
      state.vz = wr.tz * activeSpeed;
      state.mode = 'normal';
      state.wallrun = null;
      state.wallRunCooldown = 0.22;
      return;
    }

    // Check vertical bounds of wall
    if (nextY + 0.35 >= c.maxY) {
      // Crest smoothly onto the top edge if near top
      const topX = nextX - wr.nx * (cfg.wallRunOffset + r + 0.06);
      const topZ = nextZ - wr.nz * (cfg.wallRunOffset + r + 0.06);
      if (isSpaceClear(topX, c.maxY, topZ, r * 0.9, h, colliders)) {
        state.x = topX;
        state.z = topZ;
        state.y = c.maxY;
        state.vx = wr.tx * activeSpeed * 0.8;
        state.vz = wr.tz * activeSpeed * 0.8;
        state.vy = 0;
        state.grounded = true;
        state.mode = 'normal';
        state.wallrun = null;
        return;
      }
    }

    if (nextY <= 0.05 && c.minY <= 0.05) {
      // Touched ground cleanly
      state.x = nextX;
      state.z = nextZ;
      state.y = 0;
      state.vy = 0;
      state.grounded = true;
      state.mode = 'normal';
      state.wallrun = null;
      return;
    }

    if (!isSpaceClear(nextX, nextY, nextZ, r * 0.88, h, colliders, c)) {
      state.vx = wr.tx * activeSpeed * 0.3;
      state.vz = wr.tz * activeSpeed * 0.3;
      state.mode = 'normal';
      state.wallrun = null;
      state.wallRunCooldown = 0.25;
      return;
    }

    state.x = nextX;
    state.z = nextZ;
    state.y = nextY;
    state.vx = wr.tx * activeSpeed;
    state.vz = wr.tz * activeSpeed;
    state.yaw = Math.atan2(wr.tx, wr.tz);
    return;
  }

  // ------------------------------------------------------------------
  // MODE: HANG (Dead Hang / One-Hand Sword Hang, Shimmy, Ledge Jump, Climb)
  // ------------------------------------------------------------------
  if (state.mode === 'hang' && state.hang) {
    const hg = state.hang;
    hg.time += FIXED_DT;

    const tx = hg.nz;
    const tz = -hg.nx;
    const tanInput = input.moveX * tx + input.moveZ * tz;
    const fwdInput = input.moveX * -hg.nx + input.moveZ * -hg.nz;

    if (input.dropPressed) {
      const pushDist = Math.max(0, r + 0.02 - cfg.hangWallOffset);
      state.x += hg.nx * pushDist;
      state.z += hg.nz * pushDist;
      state.mode = 'normal';
      state.hang = null;
      state.regrabCooldown = 0.35;
      state.vy = -2.0;
      return;
    }

    hg.shimmyVel = 0;
    const nearLeftCorner = hg.posAlong <= hg.spanMin + 0.14;
    const nearRightCorner = hg.posAlong >= hg.spanMax - 0.14;

    if (Math.abs(tanInput) > 0.2) {
      const step = tanInput * cfg.shimmySpeed * FIXED_DT;
      const nextAlong = Math.max(hg.spanMin, Math.min(hg.spanMax, hg.posAlong + step));
      const candidateX = hg.baseX + tx * nextAlong;
      const candidateZ = hg.baseZ + tz * nextAlong;

      if (
        Math.abs(nextAlong - hg.posAlong) > 1e-5 &&
        isSpaceClear(candidateX, state.y, candidateZ, r * 0.85, h, colliders, hg.collider)
      ) {
        hg.posAlong = nextAlong;
        state.x = candidateX;
        state.z = candidateZ;
        hg.shimmyVel = tanInput * cfg.shimmySpeed;
      }
    }

    if (nearLeftCorner && tanInput < -0.25) {
      hg.oneHand = true;
      hg.oneHandSide = -1;
    } else if (nearRightCorner && tanInput > 0.25) {
      hg.oneHand = true;
      hg.oneHandSide = 1;
    } else if (hg.catchOneHandTimer > 0) {
      hg.catchOneHandTimer = Math.max(0, hg.catchOneHandTimer - FIXED_DT);
      if (hg.catchOneHandTimer === 0) hg.oneHand = false;
    } else {
      hg.oneHand = false;
    }

    const wantsAwayJump = fwdInput < -0.32;
    const wantsSideJump =
      !wantsAwayJump && (Math.abs(tanInput) > 0.35 || (hg.oneHand && Math.abs(tanInput) > 0.12));

    if (input.jumpPressed && (wantsAwayJump || wantsSideJump)) {
      let dirX = 0;
      let dirZ = 0;

      if (wantsAwayJump) {
        dirX = input.moveX * 0.18 + hg.nx * 0.92;
        dirZ = input.moveZ * 0.18 + hg.nz * 0.92;
      } else {
        const sideSign = Math.abs(tanInput) > 0.12 ? Math.sign(tanInput) : hg.oneHandSide || 1;
        dirX = tx * sideSign + hg.nx * 0.14;
        dirZ = tz * sideSign + hg.nz * 0.14;
      }

      const dLen = Math.hypot(dirX, dirZ) || 1;
      dirX /= dLen;
      dirZ /= dLen;

      if (wantsSideJump) {
        const assisted = findAdjacentLedgeTarget(
          state.x,
          hg.ledgeY,
          state.z,
          dirX,
          dirZ,
          hg.nx,
          hg.nz,
          r,
          hg.collider,
          colliders
        );
        if (assisted) {
          dirX = assisted.dirX;
          dirZ = assisted.dirZ;
        }
      }

      const pushOut = Math.max(0, r + 0.04 - cfg.hangWallOffset);
      state.x += hg.nx * pushOut;
      state.z += hg.nz * pushOut;

      const launchSpeed = wantsAwayJump ? 11.2 : 9.8;
      state.vx = dirX * launchSpeed;
      state.vz = dirZ * launchSpeed;
      state.vy = wantsAwayJump ? 14.4 : 9.6;
      state.yaw = Math.atan2(dirX, dirZ);
      state.mode = 'normal';
      state.hang = null;
      state.regrabCooldown = wantsAwayJump ? 0.24 : 0.13;
      state.wallJumpLock = wantsAwayJump ? 0.16 : 0;
      state.lastPressTick = -10000;
      state.lastGroundTick = -10000;
      events.onLedgeJump();
      return;
    }

    const wantsClimb =
      (input.jumpPressed && !wantsSideJump && !wantsAwayJump) ||
      (fwdInput > 0.48 && hg.time > 0.18 && Math.abs(tanInput) < 0.75);

    if (wantsClimb) {
      const topX = state.x - hg.nx * (cfg.hangWallOffset + r + 0.08);
      const topZ = state.z - hg.nz * (cfg.hangWallOffset + r + 0.08);
      const midX = state.x - hg.nx * 0.16;
      const midZ = state.z - hg.nz * 0.16;

      if (isSpaceClear(topX, hg.ledgeY, topZ, r, h, colliders)) {
        state.mode = 'climb';
        state.climb = {
          time: 0,
          duration: cfg.climbDuration,
          progress: 0,
          startX: state.x,
          startY: state.y,
          startZ: state.z,
          midX,
          midZ,
          endX: topX,
          endZ: topZ,
          ledgeY: hg.ledgeY,
          yaw: state.yaw,
          nx: hg.nx,
          nz: hg.nz,
        };
        state.hang = null;
        state.lastPressTick = -10000;
        events.onClimbStart();
        return;
      }
    }

    state.yaw = Math.atan2(-hg.nx, -hg.nz);
    state.vx = 0;
    state.vy = 0;
    state.vz = 0;
    return;
  }

  // ------------------------------------------------------------------
  // MODE: NORMAL (Running, Sneaking, Prone, Jumping, Dashing)
  // ------------------------------------------------------------------
  if (input.crouchPressed && state.grounded && state.dashTimer <= 0) {
    if (state.stance === 'stand') {
      state.stance = 'crouch';
    } else if (state.stance === 'crouch') {
      state.stance = 'prone';
    } else if (isSpaceClear(state.x, state.y, state.z, r, cfg.height, colliders)) {
      state.stance = 'stand';
    }
  }

  if (input.jumpPressed) {
    state.lastPressTick = state.tick;
    if (state.stance !== 'stand') state.stance = 'stand';
  }

  if (state.grounded && state.vy <= 0.01) {
    state.lastGroundTick = state.tick;
    state.airDashesLeft = maxAirDashes;
    state.airSlashStallLeft = 2;
    state.wallStepUsed = false;
  }

  const hasMove = Math.hypot(input.moveX, input.moveZ) > 0.05;

  if (
    input.dashPressed &&
    !state.swimming &&
    state.dashTimer <= 0 &&
    state.dashCooldown <= 0 &&
    (state.grounded || state.airDashesLeft > 0)
  ) {
    state.stance = 'stand';
    const dirX = hasMove ? input.moveX : Math.sin(state.yaw);
    const dirZ = hasMove ? input.moveZ : Math.cos(state.yaw);
    const dLen = Math.hypot(dirX, dirZ) || 1;
    state.dashDirX = dirX / dLen;
    state.dashDirZ = dirZ / dLen;
    state.dashTimer = 0.14;
    state.dashCooldown = 0.44;
    if (!state.grounded) state.airDashesLeft -= 1;
    state.vx = state.dashDirX * 21.0;
    state.vz = state.dashDirZ * 21.0;
    state.vy = state.grounded ? 0 : Math.max(0.5, state.vy * 0.15);
    state.yaw = Math.atan2(state.dashDirX, state.dashDirZ);
    state.wallJumpLock = 0;
    events.onDash?.();
  }

  if (state.swimming && activeWater) {
    state.dashTimer = 0;
    if (state.stance !== 'stand') state.stance = 'stand';
    state.grounded = false;
    const swimSpeed = input.sprint ? 7.6 : 5.4;
    const targetVx = input.moveX * swimSpeed + (activeWater.currentX || 0);
    const targetVz = input.moveZ * swimSpeed + (activeWater.currentZ || 0);
    if (hasMove) state.yaw = Math.atan2(input.moveX, input.moveZ);
    const stepSwim = 18.0 * FIXED_DT;
    const dvx = targetVx - state.vx;
    const dvz = targetVz - state.vz;
    const dvLen = Math.hypot(dvx, dvz);
    if (dvLen > stepSwim && dvLen > 0.0001) {
      state.vx += (dvx / dvLen) * stepSwim;
      state.vz += (dvz / dvLen) * stepSwim;
    } else {
      state.vx = targetVx;
      state.vz = targetVz;
    }
    state.airDashesLeft = maxAirDashes;
    state.wallStepUsed = false;

    const floatTargetY = liveSurfaceY - 1.16;
    if (input.jumpPressed) {
      // Dolphin breach leap out of deep water onto piers, boats & riverbanks
      state.vy = 9.6;
      state.y = Math.max(state.y, liveSurfaceY - 0.8);
      state.lastPressTick = -10000;
      events.onWaterSplash?.(state.x, liveSurfaceY, state.z, 1.25);
      events.onJump();
    } else if (input.crouchHeld) {
      // Hold C to dive underwater toward basin floor
      state.vy = Math.max(-6.5, state.vy - 20.0 * FIXED_DT);
    } else {
      const depthErr = floatTargetY - state.y;
      const buoyAccel = depthErr > 0 ? depthErr * 28.0 : depthErr * 15.0;
      state.vy += buoyAccel * FIXED_DT;
      state.vy *= Math.exp(-4.6 * FIXED_DT);
    }
    if (state.waterSplashTimer <= 0 && Math.hypot(state.vx, state.vz) > 0.9) {
      events.onWaterSplash?.(state.x, liveSurfaceY, state.z, 0.55);
      state.waterSplashTimer = 0.28;
    }
  } else {
    if (state.dashTimer > 0) {
      state.dashTimer = Math.max(0, state.dashTimer - FIXED_DT);
      state.vx = state.dashDirX * 21.0;
      state.vz = state.dashDirZ * 21.0;
      if (!state.grounded) state.vy = 0;
      if (state.dashTimer === 0) {
        if (hasMove) {
          const exitSpeed = input.sprint ? cfg.sprintSpeed : cfg.walkSpeed;
          state.vx = state.dashDirX * exitSpeed;
          state.vz = state.dashDirZ * exitSpeed;
        } else {
          state.vx = 0;
          state.vz = 0;
        }
      }
    } else {
      const baseSpeed =
        state.stance === 'prone'
          ? cfg.proneSpeed
          : state.stance === 'crouch'
            ? cfg.crouchSpeed
            : input.sprint
              ? cfg.sprintSpeed
              : cfg.walkSpeed;
      const maxSpeed = state.inWater ? baseSpeed * 0.68 : baseSpeed;
      const targetVx = input.moveX * maxSpeed + (activeWater?.currentX || 0);
      const targetVz = input.moveZ * maxSpeed + (activeWater?.currentZ || 0);

      if (hasMove) {
        state.yaw = Math.atan2(input.moveX, input.moveZ);
      }

      const baseAccel = state.grounded
        ? hasMove
          ? cfg.groundAccel
          : cfg.groundDecel
        : state.wallJumpLock > 0
          ? 0
          : hasMove
            ? cfg.airAccel
            : cfg.airDrag;
      const accel = state.inWater ? baseAccel * 0.72 : baseAccel;

      const dvx = targetVx - state.vx;
      const dvz = targetVz - state.vz;
      const dvLen = Math.hypot(dvx, dvz);
      const maxStep = accel * FIXED_DT;
      if (dvLen > maxStep && dvLen > 0.0001) {
        state.vx += (dvx / dvLen) * maxStep;
        state.vz += (dvz / dvLen) * maxStep;
      } else {
        state.vx = targetVx;
        state.vz = targetVz;
      }
    }

    if (
      state.tick - state.lastPressTick <= cfg.bufferTicks &&
      state.tick - state.lastGroundTick <= cfg.coyoteTicks
    ) {
      state.dashTimer = 0;
      state.vy = cfg.jumpVelocity;
      state.grounded = false;
      state.lastPressTick = -10000;
      state.lastGroundTick = -10000;
      if (!input.jumpHeld) {
        state.vy *= cfg.jumpCutMultiplier;
      }
      events.onJump();
    } else if (input.jumpReleased && state.vy > 0) {
      state.vy *= cfg.jumpCutMultiplier;
    }

    if (state.dashTimer <= 0) {
      let g = state.vy < 0 ? cfg.fallGravity : cfg.riseGravity;
      if (input.jumpHeld && Math.abs(state.vy) < cfg.apexThreshold) {
        g *= cfg.apexHangFactor;
      }
      state.vy = Math.max(-cfg.maxFallSpeed, state.vy - g * FIXED_DT);
    }
  }

  const prevGrounded = state.grounded;
  const prevVy = state.vy;

  // Anti-tunneling horizontal sub-stepping so fast sprints/dashes never pass through thin walls, trunks or rocks
  const moveStepX = state.vx * FIXED_DT;
  const moveStepZ = state.vz * FIXED_DT;
  const hMoveDist = Math.hypot(moveStepX, moveStepZ);
  const substeps = hMoveDist > 0.14 ? Math.min(6, Math.ceil(hMoveDist / 0.14)) : 1;
  const subDx = moveStepX / substeps;
  const subDz = moveStepZ / substeps;

  for (let si = 0; si < substeps; si++) {
    state.prevX = state.x;
    state.prevZ = state.z;
    state.x += subDx;
    resolveAxis(state, colliders, r, h, cfg.stepHeight, true);

    state.z += subDz;
    resolveAxis(state, colliders, r, h, cfg.stepHeight, false);

    resolveOverlapMTV(state, colliders, r, h);

    for (let ci = 0; ci < colliders.length; ci++) {
      const c = colliders[ci];
      if (!overlapsXZ(state.x, state.z, r + 0.08, c)) continue;
      if (c.type === 'cylinder') {
        resolveCylinderHorizontal(state, c, r, h, cfg.stepHeight);
      } else if (c.type === 'trimesh') {
        resolvePlayerTrimeshWalls(state, c, r, h, cfg.stepHeight);
      }
    }
  }

  state.y += state.vy * FIXED_DT;
  let landedOnY = null;
  let hitCeiling = false;
  const tmSupport = { landedOnY: null, ceilingY: null, checkCeiling: state.vy > 0 };

  for (const c of colliders) {
    if (!overlapsXZ(state.x, state.z, r, c)) continue;

    if (c.type === 'box') {
      if (state.y < c.maxY && state.y + h > c.minY) {
        const prevBottom = state.prevY;
        const prevTop = state.prevY + h;
        if (state.vy <= 0 && prevBottom >= c.maxY - cfg.stepHeight) {
          if (landedOnY === null || c.maxY > landedOnY) {
            landedOnY = c.maxY;
          }
        } else if (state.vy > 0 && prevTop <= c.minY + 0.15) {
          state.y = c.minY - h;
          state.vy = 0;
          hitCeiling = true;
        }
      }
    } else if (c.type === 'cylinder') {
      const dx = state.x - c.cx;
      const dz = state.z - c.cz;
      if (dx * dx + dz * dz <= (c.radius + r * 0.72) * (c.radius + r * 0.72)) {
        if (state.y < c.maxY && state.y + h > c.minY) {
          if (state.vy <= 0 && state.prevY >= c.maxY - cfg.stepHeight) {
            if (landedOnY === null || c.maxY > landedOnY) landedOnY = c.maxY;
          }
        }
      }
    } else if (c.type === 'trimesh') {
      tmSupport.landedOnY = null;
      tmSupport.ceilingY = null;
      queryTrimeshSupport(state.x, state.y, state.z, state.prevY, r, h, cfg.stepHeight, c, tmSupport);
      if (tmSupport.landedOnY !== null && (landedOnY === null || tmSupport.landedOnY > landedOnY)) {
        landedOnY = tmSupport.landedOnY;
      }
      if (tmSupport.ceilingY !== null && state.vy > 0) {
        state.y = tmSupport.ceilingY - h;
        state.vy = 0;
        hitCeiling = true;
      }
    } else if (c.type === 'ramp') {
      const surfaceY = rampHeightAt(c, state.x, state.z);
      const bottomMinY = surfaceY - c.thickness;
      if (state.vy <= 0 && state.y <= surfaceY + 0.08 && state.prevY >= bottomMinY - cfg.stepHeight) {
        if (landedOnY === null || surfaceY > landedOnY) {
          landedOnY = surfaceY;
        }
      }
    }
  }

  if (landedOnY === null && prevGrounded && state.vy <= 0) {
    let bestSnap = null;
    for (const c of colliders) {
      if (!overlapsXZ(state.x, state.z, r, c)) continue;
      if (c.type === 'trimesh') {
        tmSupport.landedOnY = null;
        tmSupport.ceilingY = null;
        tmSupport.checkCeiling = false;
        queryTrimeshSupport(state.x, state.y - 0.16, state.z, state.y + 0.15, r, h, cfg.stepHeight, c, tmSupport);
        if (tmSupport.landedOnY !== null) {
          const drop = state.y - tmSupport.landedOnY;
          if (drop > 0 && drop <= 0.36 && (bestSnap === null || tmSupport.landedOnY > bestSnap)) {
            bestSnap = tmSupport.landedOnY;
          }
        }
        continue;
      }
      const topY = c.type === 'ramp' ? rampHeightAt(c, state.x, state.z) : c.maxY;
      const drop = state.y - topY;
      if (drop > 0 && drop <= 0.34) {
        if (bestSnap === null || topY > bestSnap) bestSnap = topY;
      }
    }
    if (bestSnap !== null) {
      landedOnY = bestSnap;
    }
  }

  if (landedOnY !== null) {
    state.y = landedOnY;
    if (!prevGrounded && prevVy < -3.0) {
      events.onLand(Math.abs(prevVy));
    }
    state.vy = 0;
    state.grounded = true;
    state.airDashesLeft = maxAirDashes;
    state.airSlashStallLeft = 2;
    state.wallStepUsed = false;
    if (activeWater && state.waterSplashTimer <= 0 && Math.hypot(state.vx, state.vz) > 1.35) {
      events.onWaterSplash?.(state.x, activeWater.surfaceY, state.z, 0.48);
      state.waterSplashTimer = 0.24;
    }
  } else {
    state.grounded = false;
    if (state.stance !== 'stand') state.stance = 'stand';
  }

  // --- Airborne Wall-Interaction Priority:
  // 1. Ledge Catch (near top lip)
  // 2. Wall-Run (oblique along tall wall)
  // 3. Wall-Step (head-on upward boost) ---
  if (!state.grounded && !hitCeiling) {
    if (state.regrabCooldown <= 0 && state.vy < 8.5 && state.vy > -20.0) {
      tryCatchLedge(state, input, colliders, events, maxAirDashes);
    }
    if (state.mode === 'normal' && state.wallRunCooldown <= 0 && state.vy > -11.5) {
      tryStartWallRun(state, input, colliders, events, weapon);
    }
    if (state.mode === 'normal' && !state.wallStepUsed && state.vy > -6.5 && hasMove) {
      tryWallStep(state, input, colliders, events);
    }
  }
}

function tryStartWallRun(state, input, colliders, events, weapon) {
  const cfg = PHYSICS_CONFIG;
  const r = cfg.radius;
  const h = cfg.height;
  const hSpeed = Math.hypot(state.vx, state.vz);
  if (hSpeed < 4.4) return;

  const maxAirDashes = weapon?.maxAirDashes ?? 1;
  const wallRunSpeed = weapon?.wallRunSpeed ?? 12.0;

  for (const c of colliders) {
    if (c.type !== 'box') continue;
    if (c.maxY - c.minY < 2.1) continue;
    if (state.y + 0.35 >= c.maxY - 0.15 || state.y + h <= c.minY + 0.2) continue;

    const cx = Math.max(c.minX, Math.min(c.maxX, state.x));
    const cz = Math.max(c.minZ, Math.min(c.maxZ, state.z));
    const dx = state.x - cx;
    const dz = state.z - cz;
    const dist = Math.hypot(dx, dz);

    if (dist < 0.08 || dist > r + 0.34) continue;

    let nx = 0;
    let nz = 0;
    if (Math.abs(dx) >= Math.abs(dz)) {
      nx = dx >= 0 ? 1 : -1;
    } else {
      nz = dz >= 0 ? 1 : -1;
    }

    // Must be moving obliquely along the wall face (not head-on)
    let tx = nz;
    let tz = -nx;
    const tanDot = state.vx * tx + state.vz * tz;
    if (tanDot < 0) {
      tx = -tx;
      tz = -tz;
    }
    const tanSpeed = Math.abs(tanDot);
    const align = tanSpeed / hSpeed;
    if (tanSpeed < 4.0 || align < 0.52) continue;

    // Also require player input isn't steering strongly away from wall
    const awayDot = input.moveX * nx + input.moveZ * nz;
    if (awayDot > 0.65) continue;

    // Ensure enough remaining wall length ahead (>= 1.0u)
    const spanRemaining =
      Math.abs(nx) > 0.5
        ? tz > 0
          ? c.maxZ - state.z
          : state.z - c.minZ
        : tx > 0
          ? c.maxX - state.x
          : state.x - c.minX;
    if (spanRemaining < 0.9) continue;

    const snapX = Math.abs(nx) > 0.5 ? (nx > 0 ? c.maxX : c.minX) + nx * cfg.wallRunOffset : state.x;
    const snapZ = Math.abs(nz) > 0.5 ? (nz > 0 ? c.maxZ : c.minZ) + nz * cfg.wallRunOffset : state.z;
    if (!isSpaceClear(snapX, state.y, snapZ, r * 0.85, h, colliders, c)) continue;

    // Right vector in Three.js (+Y up, F=(tx,tz)): Right = (-tz, tx).
    // Wall is on -normal side: dot(Right, -normal) > 0 -> right wall (+1), else left wall (-1).
    const wallSide = (-tz) * -nx + tx * -nz > 0 ? 1 : -1;

    state.mode = 'wallrun';
    state.x = snapX;
    state.z = snapZ;
    state.vx = tx * wallRunSpeed;
    state.vz = tz * wallRunSpeed;
    state.vy = Math.max(state.vy * 0.4, 2.8);
    state.yaw = Math.atan2(tx, tz);
    state.airDashesLeft = maxAirDashes;
    state.wallStepUsed = false;
    state.wallrun = {
      collider: c,
      nx,
      nz,
      tx,
      tz,
      wallSide,
      time: 0,
      maxTime: 1.65,
    };

    events.onWallRunStart?.(wallSide);
    return;
  }
}

function tryWallStep(state, input, colliders, events) {
  const cfg = PHYSICS_CONFIG;
  const r = cfg.radius;
  const probeDist = r + 0.24;
  const probeX = state.x + input.moveX * probeDist;
  const probeZ = state.z + input.moveZ * probeDist;

  for (const c of colliders) {
    if (c.type !== 'box') continue;
    if (c.maxY - c.minY < 1.35) continue;
    if (!overlapsXZ(probeX, probeZ, 0.08, c)) continue;

    const deltaTop = c.maxY - state.y;
    if (deltaTop < 1.2 || deltaTop > 3.2) continue;

    const cx = Math.max(c.minX, Math.min(c.maxX, state.x));
    const cz = Math.max(c.minZ, Math.min(c.maxZ, state.z));
    const dx = state.x - cx;
    const dz = state.z - cz;
    let nx = 0;
    let nz = 0;
    if (Math.abs(dx) >= Math.abs(dz)) nx = dx >= 0 ? 1 : -1;
    else nz = dz >= 0 ? 1 : -1;

    // Only boost when pressing mostly head-on into the wall
    const headOn = input.moveX * -nx + input.moveZ * -nz;
    if (headOn < 0.72) continue;

    state.wallStepUsed = true;
    state.vy = Math.max(state.vy, 11.4);
    events.onWallStep?.();
    return;
  }
}

function tryCatchLedge(state, input, colliders, events, maxAirDashes = 1) {
  const cfg = PHYSICS_CONFIG;
  const r = cfg.radius;
  const h = cfg.height;
  const handY = state.y + cfg.hangHandOffset;
  const faceDirX = Math.sin(state.yaw);
  const faceDirZ = Math.cos(state.yaw);

  for (const c of colliders) {
    if (c.type !== 'box') continue;
    if (c.maxY - c.minY < 1.35) continue;
    if (c.maxY < handY - 0.58 || c.maxY > handY + 0.45) continue;

    const cx = Math.max(c.minX, Math.min(c.maxX, state.x));
    const cz = Math.max(c.minZ, Math.min(c.maxZ, state.z));
    const dx = state.x - cx;
    const dz = state.z - cz;
    const dist = Math.hypot(dx, dz);

    if (dist < 0.04 || dist > r + 0.38) continue;

    let nx = 0;
    let nz = 0;
    if (Math.abs(dx) >= Math.abs(dz)) {
      nx = dx >= 0 ? 1 : -1;
    } else {
      nz = dz >= 0 ? 1 : -1;
    }

    const facingInto = faceDirX * -nx + faceDirZ * -nz;
    const velInto = state.vx * -nx + state.vz * -nz;
    const inputInto = input.moveX * -nx + input.moveZ * -nz;
    if (facingInto < -0.25 && velInto < 0.05 && inputInto < 0.05) continue;

    const tx = nz;
    const tz = -nx;
    const wallMargin = Math.min(0.32, (Math.abs(tx) > 0.5 ? c.maxX - c.minX : c.maxZ - c.minZ) * 0.25);

    let baseX, baseZ, spanMin, spanMax, posAlong;
    if (Math.abs(nx) > 0.5) {
      baseX = (nx > 0 ? c.maxX : c.minX) + nx * cfg.hangWallOffset;
      baseZ = c.minZ;
      const len = c.maxZ - c.minZ;
      spanMin = wallMargin;
      spanMax = Math.max(wallMargin, len - wallMargin);
      if (tz < 0) {
        baseZ = c.maxZ;
        posAlong = Math.max(spanMin, Math.min(spanMax, c.maxZ - state.z));
      } else {
        posAlong = Math.max(spanMin, Math.min(spanMax, state.z - c.minZ));
      }
    } else {
      baseZ = (nz > 0 ? c.maxZ : c.minZ) + nz * cfg.hangWallOffset;
      const len = c.maxX - c.minX;
      spanMin = wallMargin;
      spanMax = Math.max(wallMargin, len - wallMargin);
      if (tx < 0) {
        baseX = c.maxX;
        posAlong = Math.max(spanMin, Math.min(spanMax, c.maxX - state.x));
      } else {
        baseX = c.minX;
        posAlong = Math.max(spanMin, Math.min(spanMax, state.x - c.minX));
      }
    }

    const hangX = baseX + tx * posAlong;
    const hangZ = baseZ + tz * posAlong;
    const hangY = c.maxY - cfg.hangHandOffset;

    if (!isSpaceClear(hangX, hangY, hangZ, r * 0.85, h, colliders, c)) continue;
    const topX = hangX - nx * (cfg.hangWallOffset + r + 0.08);
    const topZ = hangZ - nz * (cfg.hangWallOffset + r + 0.08);
    if (!isSpaceClear(topX, c.maxY, topZ, r * 0.9, h, colliders)) continue;

    const latVel = state.vx * tx + state.vz * tz;
    const nearEdge = posAlong <= spanMin + 0.25 || posAlong >= spanMax - 0.25;
    const isOneHandCatch = Math.abs(latVel) > 2.8 || nearEdge;
    const oneHandSide = Math.abs(latVel) > 0.5 ? Math.sign(latVel) : posAlong <= spanMin + 0.25 ? -1 : 1;

    state.mode = 'hang';
    state.dashTimer = 0;
    state.airDashesLeft = maxAirDashes;
    state.airSlashStallLeft = 2;
    state.wallStepUsed = false;
    state.x = hangX;
    state.y = hangY;
    state.z = hangZ;
    state.vx = 0;
    state.vy = 0;
    state.vz = 0;
    state.grounded = false;
    state.yaw = Math.atan2(-nx, -nz);
    state.hang = {
      collider: c,
      nx,
      nz,
      ledgeY: c.maxY,
      baseX,
      baseZ,
      spanMin,
      spanMax,
      posAlong,
      time: 0,
      shimmyVel: 0,
      oneHand: isOneHandCatch,
      oneHandSide,
      catchOneHandTimer: isOneHandCatch ? 0.34 : 0,
      impactSpeed: Math.abs(state.prevY - state.y) / FIXED_DT,
    };

    events.onLedgeGrab(isOneHandCatch);
    return;
  }
}

function findAdjacentLedgeTarget(x, ledgeY, z, dirX, dirZ, wallNx, wallNz, r, sourceCollider, colliders) {
  let best = null;
  let bestScore = -Infinity;

  for (const c of colliders) {
    if (c === sourceCollider || c.type !== 'box') continue;
    if (c.maxY - c.minY < 1.35) continue;
    if (c.maxY < ledgeY - 2.2 || c.maxY > ledgeY + 2.4) continue;

    const cx = Math.max(c.minX, Math.min(c.maxX, x)) + wallNx * (r + 0.05);
    const cz = Math.max(c.minZ, Math.min(c.maxZ, z)) + wallNz * (r + 0.05);
    const toX = cx - x;
    const toZ = cz - z;
    const dist = Math.hypot(toX, toZ);
    if (dist < 1.4 || dist > 6.8) continue;

    const ndx = toX / dist;
    const ndz = toZ / dist;
    const align = ndx * dirX + ndz * dirZ;
    if (align < 0.55) continue;

    const score = align * 2.0 - dist * 0.12;
    if (score > bestScore) {
      bestScore = score;
      const bx = dirX * 0.25 + ndx * 0.75;
      const bz = dirZ * 0.25 + ndz * 0.75;
      const bl = Math.hypot(bx, bz) || 1;
      best = { dirX: bx / bl, dirZ: bz / bl };
    }
  }
  return best;
}

function resolveCylinderHorizontal(state, c, r, h, stepHeight) {
  if (state.y >= c.maxY - 0.002 || state.y + h <= c.minY + 0.002) return;
  if (c.maxY - state.y <= stepHeight && state.grounded) return;
  const dx = state.x - c.cx;
  const dz = state.z - c.cz;
  const sumR = c.radius + r;
  const dSq = dx * dx + dz * dz;
  if (dSq >= sumR * sumR) return;
  const d = Math.sqrt(dSq);
  let ux = 1;
  let uz = 0;
  if (d > 1e-4) {
    ux = dx / d;
    uz = dz / d;
  }
  state.x = c.cx + ux * (sumR + SKIN);
  state.z = c.cz + uz * (sumR + SKIN);
  const vn = state.vx * ux + state.vz * uz;
  if (vn < 0) {
    state.vx -= vn * ux;
    state.vz -= vn * uz;
  }
}

function isSpaceClear(x, y, z, r, h, colliders, ignoreCollider = null) {
  for (const c of colliders) {
    if (c === ignoreCollider) continue;
    if (c.type === 'box') {
      if (!overlapsXZ(x, z, r * 0.9, c)) continue;
      if (y + 0.05 < c.maxY && y + h - 0.05 > c.minY) {
        return false;
      }
    } else if (c.type === 'cylinder') {
      if (y + 0.05 < c.maxY && y + h - 0.05 > c.minY) {
        const dx = x - c.cx;
        const dz = z - c.cz;
        const sr = c.radius + r * 0.85;
        if (dx * dx + dz * dz < sr * sr) return false;
      }
    } else if (c.type === 'trimesh') {
      if (!overlapsXZ(x, z, r * 0.9, c)) continue;
      if (
        trimeshContainsPoint(x, y + 0.45, z, r * 0.85, c) ||
        trimeshContainsPoint(x, y + h - 0.25, z, r * 0.85, c)
      ) {
        return false;
      }
    }
  }
  return true;
}

function resolveAxis(state, colliders, r, h, stepHeight, isX) {
  for (const c of colliders) {
    if (c.type !== 'box' && c.type !== 'ramp') continue;
    if (!overlapsXZ(state.x, state.z, r, c)) continue;

    if (c.type === 'ramp') {
      const surfaceY = rampHeightAt(c, state.x, state.z);
      if (state.y + stepHeight >= surfaceY && state.y <= surfaceY + 0.2) {
        state.y = Math.max(state.y, surfaceY);
        continue;
      }
      if (state.y + h > c.yStart + 0.002 && state.y < surfaceY - stepHeight) {
        clampByPrevAxis(state, c, r, isX);
      }
      continue;
    }

    if (state.y < c.maxY - 0.002 && state.y + h > c.minY + 0.002) {
      if (c.maxY - state.y <= stepHeight && state.grounded) {
        if (isSpaceClear(state.x, c.maxY, state.z, r, h, colliders)) {
          state.y = c.maxY;
          continue;
        }
      }
      clampByPrevAxis(state, c, r, isX);
    }
  }
}

function clampByPrevAxis(state, c, r, isX) {
  if (isX) {
    if (state.prevX + r <= c.minX + 0.02) {
      state.x = c.minX - r - SKIN;
      if (state.vx > 0) state.vx = 0;
    } else if (state.prevX - r >= c.maxX - 0.02) {
      state.x = c.maxX + r + SKIN;
      if (state.vx < 0) state.vx = 0;
    }
  } else {
    if (state.prevZ + r <= c.minZ + 0.02) {
      state.z = c.minZ - r - SKIN;
      if (state.vz > 0) state.vz = 0;
    } else if (state.prevZ - r >= c.maxZ - 0.02) {
      state.z = c.maxZ + r + SKIN;
      if (state.vz < 0) state.vz = 0;
    }
  }
}

function resolveOverlapMTV(state, colliders, r, h) {
  for (let pass = 0; pass < 2; pass++) {
    for (const c of colliders) {
      if (c.type !== 'box') continue;
      if (state.y >= c.maxY - 0.002 || state.y + h <= c.minY + 0.002) continue;
      if (!overlapsXZ(state.x, state.z, r, c)) continue;

      const penLeft = (state.x + r) - c.minX;
      const penRight = c.maxX - (state.x - r);
      const penBack = (state.z + r) - c.minZ;
      const penFront = c.maxZ - (state.z - r);

      const minPen = Math.min(penLeft, penRight, penBack, penFront);
      if (minPen <= 0) continue;

      if (minPen === penLeft) {
        state.x = c.minX - r - SKIN;
        if (state.vx > 0) state.vx = 0;
      } else if (minPen === penRight) {
        state.x = c.maxX + r + SKIN;
        if (state.vx < 0) state.vx = 0;
      } else if (minPen === penBack) {
        state.z = c.minZ - r - SKIN;
        if (state.vz > 0) state.vz = 0;
      } else {
        state.z = c.maxZ + r + SKIN;
        if (state.vz < 0) state.vz = 0;
      }
    }
  }
}
