---
name: vibe-3d-router
description: >
  Decide which 3D project elements to build procedurally in code vs generate with Tripo Studio MCP,
  pick cost-effective models within account entitlements (including Basic HD v2.5 export limits),
  enforce single-subject prompts and complete export/animation chains, and normalize imported assets
  with graceful fallback. Use alongside tripo-studio-mcp whenever building a 3D game, interactive web
  showcase, Blender/UE/Unity scene, or 3D-printable model from a user brief.
metadata:
  version: "0.2.0"
---

# Vibe 3D Router

**Core rule: Code builds the world; Tripo creates the heroes.**

Use this skill *before* calling any Tripo MCP generation tool. It complements
[`tripo-studio-mcp`](https://github.com/Tripo-Developer/Tripo-Studio-MCP)
(which owns exact tool schemas, delivery, and credit pricing) by deciding **what** to generate,
**which** model, texture, and workflow chain to use, and **how** to integrate outputs cleanly.

See also:
- [Normalization Checklist & Loader Snippets](references/normalization-checklist.md)
- [Compact Prompt Snippet (for ChatGPT / Prompt-only Hosts)](references/chatgpt-prompt-snippet.md)

## 1. Asset Routing Decision Tree

Before generating anything, partition every requested element into one of three buckets:

| Bucket | Put these here | Why |
| --- | --- | --- |
| **`procedural_code`** (build in Three.js / Blender / Unity / OpenSCAD — **0 Tripo calls**) | Terrain, roads, water, skyboxes, fog, lighting, particles/VFX, camera rigs, UI/HUD, physics/collisions, game logic; architectural shells, rooms, corridors, floating platforms, coins/markers; simple low-poly geometric primitives (boxy patrol robots, 3D data charts); **all 2D projects**; **tolerance-critical parametric CAD prints** (exact mm dimensions, wall thickness, pegboard hooks/trays) | Code gives exact collision, crisp dimensions, 60 FPS WebGL perf, and zero credit cost. Sending full corridors, simple blocky robots, or exact-mm CAD boxes to generative 3D degrades quality. |
| **`reuse_existing`** (**0 Tripo calls**) | Any `.glb`, `.fbx`, `.obj`, or `.stl` already present in the workspace | Never regenerate an asset the user already supplied. |
| **`tripo_mcp`** (generate via Tripo Studio MCP) | Realistic, anime, or stylized **characters, NPCs, creatures, bosses, figurines**; high-identity **hero props** and featured foreground props that must visually match generated characters (sculpted vehicles, weapons, statues, weathered supply crates/chests, anatomical organs, miniature diorama reliefs) | Procedural scripts cannot match organic silhouettes, facial details, PBR textures, or cohesive art style with nearby hero assets. |

### Instance deduplication (mandatory)
If a scene repeats the same asset (e.g., 5 identical stone gates, multiple matching trees, identical enemies), **generate exactly 1 unique model** via Tripo MCP and place `N` instanced copies in code (`InstancedMesh` / linked duplicates). Never invoke Tripo `N` times for identical geometry.

## 2. Model Selection, Account Tier, Textures & Export Guardrails

Always verify account entitlements against `tripo-studio-mcp/references/credit-rules.md` **end-to-end (generation AND export)**:

- **`basic` tier (hard constraint — generation + export)**:
  - On MCP, `basic` has **no free trials**, **cannot use `smart_mesh_p2` (100 cr)**, `tripo_multiview_to_model`, or `tripo_segment_model`.
  - **Export gate**: `basic` accounts can **only export `hd_v2_5`** (up to 15 models/month). Whenever a `basic` user needs downloadable files (GLB/FBX/STL) for Three.js, Blender, Unity, or a slicer, **pin generation to `hd_v2_5` (15 cr base + 10 cr 2K texture = 25 cr)** and include explicit `tripo_export_model` calls plus a monthly quota check. Never pick `hd_v3_5` or `hd_v3_1` for a `basic` user who needs exported files.
- **Paid tiers (`Starter` / `Pro` / `Advanced` / `Max`)**:
  - **Default hero model**: **`hd_v3_5`** (30 cr base) for characters, creatures, vehicles, anatomical exhibits, and 3D-printable figurines. Do **not** default to `smart_mesh_p2` (100 cr) unless the user explicitly demands quad-retopo P2 topology and budget comfortably allows it.
  - **Supporting foreground props**: **`hd_v3_1`** (15 cr base) when keeping visual cohesion with hero assets at lower credit spend.
  - **Textures default ON**: For games, web showcases, and VFX within normal budget, **keep 2K texture enabled (+10 cr)** so hero assets ship ready-to-render instead of flat-shaded untextured clay. Disable textures *only* when the user asks for untextured sculpts/printing, medical schematic shading, or under an extreme credit squeeze where textures would breach the cap.
  - **Always plan `tripo_export_model`**: Every generated asset intended for a local engine, browser, or slicer must include an explicit `tripo_export_model` call in the plan (0 credits, subject to plan quota). Never leave export ambiguous.
- **Pre-flight batch quote**:
  - Whenever a project needs `>= 2` unique generated models, has an explicit credit cap, or hits a tier export limit, present a concise **Asset Manifest** (asset name, bucket, instance count, model version, texture setting, per-asset and total estimated credits) **before** executing batch generation, and stay within the user's cap.

## 3. Prompt Hygiene & Workflow Chains

- **Single isolated subject only**: Prompts passed to Tripo must describe **one standalone object**. Never include `full scene`, `entire city/room/street/level`, or `with background/floor/pedestal/plinth/terrain/on level ground`.
- **Character pose**: Every humanoid or animatable character generation—including `tripo_image_to_model` when a guiding prompt is supported—must specify **`A-pose`** or **`T-pose`** (or `neutral standing pose`, arms clear of torso/cloak) so rigging and animation do not deform.
- **Match the downstream workflow chain**:
  - **Animated / playable character** (walk/run/jump/dance/combat/special-move) → `generate` → `tripo_rig_model` → `tripo_list_motion_presets` (for preset clips) → `tripo_retarget_model` → `tripo_export_model` (baked mesh + `animations`).
  - **Single concept image needing accurate 4-sided vehicle/product silhouette** (paid tier) → `tripo_generate_multiview_images` (verify direction mapping) → `tripo_multiview_to_model` → `tripo_export_model`.
  - **Interactive exploded view / part-by-part callouts** (paid tier, e.g., anatomy/machinery) → `hd_v3_5` → `tripo_segment_model` → `tripo_export_model`.
  - **3D-printable sculptural model** → `hd_v3_5` → `tripo_export_model` (STL/3MF), then scale to exact target mm height and flatten only the build-plate base in Blender/post-processing while preserving intentional sculptural openings (e.g., teeth gaps).
  - **Blender / VFX delivery** → export via `tripo_export_model` (`fbx` with `fbx_preset: blender` & `texture_packaging: embedded`, or verify/decode `EXT_meshopt_compression` on GLB).

## 4. Post-Import Normalization & Graceful Degradation

Every Tripo model integrated into a 3D scene must explicitly enforce **all 4 normalization steps** in the loader or Blender import script (never omit scale or facing even for single-asset or image-to-3D projects):
1. **Explicit real-world scale**: Rescale bounding box to concrete metric/millimeter dimensions (e.g., character `1.65–1.78 m`, sports car `4.5 m`, anatomical heart `0.12 m`, figurine `100 mm`).
2. **Ground contact**: Shift pivot/offset so local `y_min = 0` (or `z_min = 0` in Blender Z-up) with zero floating or sinking.
3. **Consistent facing**: Align forward axis consistently (e.g., `+Z` in Three.js) across every scene asset.
4. **Format & runtime check**: Configure `MeshoptDecoder` / decode `EXT_meshopt_compression` for Blender if needed, and enforce WebGL triangle/texture budgets (or watertight/manifold slicer checks for 3D printing).

### Failure recovery
If any MCP task in a batch fails, expires, or hits insufficient credits:
- Integrate all succeeded assets normally.
- Substitute a named, properly scaled placeholder proxy (matching collision bounds and triggers) for the failed asset so the prototype stays playable/runnable.
- Report the exact failed asset name, `task_id`, and safe error message; never silently pretend it succeeded or block the entire build.
