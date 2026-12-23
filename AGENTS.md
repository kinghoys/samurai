# Samurai Shadow (`greybox-parkour`) — Project Rules

## Adding or Updating Characters (`src/fbxCharacters.js`, `src/testPlaneMap.js`)

Whenever integrating a new FBX/GLB/Mixamo/Blender character or bot, apply **all** requirements below and verify on **Test Plane (Anim)** (`?map=test_plane`) before shipping:

1. **Skeleton Inspection & Deduplication (`buildFbxRigInstance`)**
   - Inspect all bone names, parent chains, rest axes (`Y-up` vs `Armature -90° X` `Z-up`), and `SkinnedMesh.skeleton.bones` bindings before writing `MODEL_SPECS`.
   - Keep **only rootmost bones** in `rec.items` (exclude any bone that has an ancestor in `matchedSet`). Never rotate nested duplicate bone chains (`Thigh -> Thigh -> Thigh`) — doing so multiplies rotations (`5x–14x`) and tears meshes apart.
   - Map `wristL`/`wristR` strictly to an actual wrist/palm bone (never alias `wrist` to the same bone as `forearm`, or `wrist` overwrites elbow motion). If no wrist bone exists, omit `wristL`/`wristR` so `mountHandSocket` falls back to `forearm`.
   - Copy `forearmL.alignQuat` / `forearmR.alignQuat` onto `wristL` / `wristR` in `ensureLimbAlignments()` so A-pose hands align cleanly to T-pose clips.

2. **Axis-Safe Hip Height & Grounding**
   - Never apply raw `+delta` to `bone.position.y`. Transform character-space vertical delta `(0, worldDeltaY / it.parentScale, 0)` through `it.pCharInv` into `it.bone.position` in both `stepKayKitMocap` and procedural `update` so `Z-up` Armatures bob/crouch vertically and feet stay planted at `y = 0`.

3. **Weapon Alignment ("Swords Up, Bow Forwards")**
   - **Skinned weapons (`weaponUrl`):** Bake `SkinnedMesh` weapon geometry into a normalized static `Mesh` (`+Z` forward, grip at `(0,0,0)`, length `1.0`); never clone live unscaled armatures onto character hands.
   - **Melee weapons (`rebuildHeldWeapon`):** Pitch swords, axes, and hammers cleanly **up & forward** (`meleePitchX` tuned so `Idle` has `bladeUpY >= +0.35` and `bladeDotFwd >= +0.60`), and set `bladeTipLocal` at `(0, -Math.sin(meleePitchX) * len, Math.cos(meleePitchX) * len)` so slash trails match the blade tip.
   - **Astral Bow (`[9]`):** Mount on `leftWeaponSocket` and run `alignBowForward(state)` every frame so the bow stays upright (`bowUp.y >= 0.95`) and aims straight forward (`bowDotFwd >= 0.95`) across `Bow Idle`, `Bow Draw`, and `Run`.

4. **Mandatory Verification**
   - Test both `MOCAP` and `PROCEDURAL` (`[U]`) and bot patrol/combat (`[Z]`) on **Test Plane (Anim)** (`?map=test_plane`).
   - Run `npm run build` and headless Playwright checks measuring weapon vectors (`bladeUpY`, `bowDotFwd`), visual close-ups (`Idle`, `Guard`, `Melee Swing`, `Bow Draw`, `Run`), and `0` console / `0` HTTP errors.
