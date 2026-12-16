---
name: vibe-3d-router
description: >
  Decide which 3D project elements to build procedurally in code vs generate with Tripo Studio MCP,
  match model families and poly budgets (HD v3.5/v3.1 vs Retopo/Smart Low-Poly vs Smart Mesh P2 vs Basic HD v2.5)
  to each use case and account tier, enforce single-subject prompts and complete export/animation chains,
  and normalize imported assets with graceful fallback. Use alongside tripo-studio-mcp whenever building a
  3D game, interactive web showcase, Blender/UE/Unity scene, or 3D-printable model from a user brief.
metadata:
  version: "0.4.0"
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
| **`procedural_code`** (build in Three.js / Blender / Unity / OpenSCAD — **0 Tripo calls**) | Terrain, roads, water, skyboxes, fog, lighting, particles/VFX, camera rigs, UI/HUD, physics/collisions, game logic; architectural shells, houses, rooms, corridors, fences, floating platforms, coins/markers; simple low-poly geometric primitives (boxy patrol robots, voxel grid cubes, 3D data charts); **all 2D projects**; **tolerance-critical parametric CAD prints** (exact mm dimensions, wall thickness, pegboard hooks/trays, PCB enclosures) | Code gives exact collision, crisp dimensions, 60 FPS WebGL perf, and zero credit cost. Sending full corridors, simple blocky robots, voxel cubes, or exact-mm CAD boxes to generative 3D degrades quality. |
| **`reuse_existing`** (**0 Tripo calls**) | Any `.glb`, `.fbx`, `.obj`, or `.stl` already present in the workspace, or any existing Studio `model_id` being iteratively edited | Never regenerate geometry the user already supplied or already approved in Studio. |
| **`tripo_mcp`** (generate or iteratively edit via Tripo Studio MCP) | Realistic, anime, or stylized **characters, NPCs, creatures, bosses, figurines**; high-identity **hero props** and featured foreground props that must visually match generated characters (sculpted vehicles, weapons, statues, weathered supply crates/chests, anatomical organs, miniature diorama reliefs) | Procedural scripts cannot match organic silhouettes, facial details, PBR textures, or cohesive art style with nearby hero assets. |

### Instance deduplication & pushback (mandatory)
- **Deduplicate repeated assets**: If a scene repeats the same asset (e.g., 5 identical stone gates, 30 matching trees, identical enemies), **generate exactly 1 unique model** via Tripo MCP and place `N` instanced copies in code (`InstancedMesh` / Unity Prefab / linked duplicates). Never invoke Tripo `N` times for identical geometry.
- **Push back on "generate everything" requests**: Even if a user asks to "generate everything with Tripo to save coding," politely explain the trade-off and keep terrain, roads, skyboxes, fences, architectural shells/houses, and corridors in `procedural_code`, routing only organic characters and featured sculpted props to `tripo_mcp`.

## 2. Model Selection, Account Tier, Textures & Export Guardrails

Always verify account entitlements against `tripo-studio-mcp/references/credit-rules.md` **end-to-end (generation AND export)**:

- **Unknown / unspecified account tier (default to paid quality — never preemptively downgrade)**:
  - Tripo Studio MCP does not expose an account-tier lookup tool. When the user does **not** mention their plan tier, **do NOT defensively downgrade to `hd_v2_5`**. Default to **`hd_v3_5`** (hero assets) and **`hd_v3_1`** (supporting props) so paid users do not silently receive low-detail v2.5 meshes.
  - Pin to `hd_v2_5` **only** when the user explicitly states they are on **`Basic` / free tier**, or if a live `tripo_export_model` call returns an export entitlement error.
- **Explicit `basic` tier (hard constraint — generation + export)**:
  - On MCP, `basic` has **no free trials**, **cannot use `smart_mesh_p2` (100 cr)**, `tripo_multiview_to_model`, or `tripo_segment_model`.
  - **Export gate**: `basic` accounts can **only export `hd_v2_5`** (up to 15 models/month). Whenever an explicit `basic` user needs downloadable files (GLB/FBX/STL) for Three.js, Blender, Unity, or a slicer, **pin generation to `hd_v2_5` (15 cr base + 10 cr 2K texture = 25 cr)** and include explicit `tripo_export_model` calls plus a monthly quota check. Never pick `hd_v3_5` or `hd_v3_1` for an explicit `basic` user who needs exported files.
- **Paid tiers (`Starter` / `Pro` / `Advanced` / `Max`) & unspecified tier — pick the right model family & poly budget**:

  | Use Case | Model & Poly Strategy | Reference Credits (incl. 2K tex) | Why |
  | --- | --- | --- | --- |
  | **Vibe-coding prototypes (1–3 desktop heroes), 3D printing, high-detail exhibits (anatomy/statues/showcases)** | **`hd_v3_5`** (30 cr) for heroes; **`hd_v3_1`** (15 cr) for supporting foreground props | **40 cr** / **25 cr** | Highest silhouette/surface fidelity per credit; 1–3 Meshopt-compressed heroes run smoothly at 60 FPS on desktop WebGL/engines. |
  | **Mobile WebGL, mini-games (`< 5 MB` bundle), or high-instance assets (`>= 10` on-screen copies: 30 trees, enemy swarms)** | **`hd_v3_1` / `hd_v3_5` + Retopology** (`triangle` +5 cr / `quad` +10 cr) or **`tripo_smart_low_poly_model`** (+30 cr, paid tier); or **`smart_mesh_p1`** (35 cr, ≤ 20K tris, ~2s) for fast low-poly props | **30–45 cr** (Retopo / P1) · **55–70 cr** (Smart Low-Poly) | Raw HD meshes can exceed 100k–2M tris and choke mobile GPUs or large `InstancedMesh` batches; cap per-instance meshes to **5k–15k tris** at half the cost of P2. |
  | **Production real-time game/VRM characters with heavy deformation (joints/facial/hair physics), strict `symmetry` hard-surface mechs/vehicles, or DCC-editable quad topology (Blender/Maya/ZBrush)** | **`smart_mesh_p2`** (100 cr base, ≤ 50K tris / 25K native quads, ~10s; only model supporting `symmetry`) — **proactively select on paid tiers when budget comfortably allows** (`>= 150 cr` headroom for the hero) or when explicitly requested | **110–120 cr** (2K / 4K) | Native quad-dominant edge flow prevents rigging/deformation tearing and eliminates manual retopo in DCC pipelines. **Never** pick P2 for 3D printing, static exhibits, tight-budget prototypes, or `basic` accounts. |

  - **Textures default ON**: For games, web showcases, and VFX within normal budget, **keep 2K texture enabled (+10 cr)** so hero assets ship ready-to-render instead of flat-shaded untextured clay. Disable textures *only* when the user asks for untextured sculpts/printing, medical schematic shading, or under an extreme credit squeeze where textures would breach the cap.
  - **Always plan `tripo_export_model`**: Every generated or edited asset intended for a local engine, browser, or slicer must include an explicit `tripo_export_model` call in the plan (0 credits, subject to plan quota). Never leave export ambiguous.
- **Pre-flight batch quote vs execution gate**:
  - Whenever a project needs `>= 2` unique generated models, has an explicit credit cap, or hits a tier export limit, present a concise **Asset Manifest** (asset name, bucket, instance count, model version, texture setting, per-asset and total estimated credits) **before** executing batch generation, and stay within the user's cap.
  - **Halt with 0 write MCP calls ONLY when** the user explicitly forbids calling tools yet (e.g., "quote only / do not generate yet") or when a hard tier/budget violation prevents execution (e.g., `basic` requesting `smart_mesh_p2` or `0` credit budget). Otherwise—including briefs that say "list the manifest/estimate and build/export"—output the Asset Manifest inline and proceed directly with execution.

## 3. Prompt Hygiene & Workflow Chains

- **Single isolated subject only**: Prompts passed to Tripo must describe **one standalone object**. Never include `full scene`, `entire city/room/street/level`, or `with background/floor/pedestal/plinth/terrain/on level ground`.
- **Character pose**: Every humanoid or animatable character generation—including `tripo_image_to_model` when a guiding prompt is supported—must specify **`A-pose`** or **`T-pose`** (or `neutral standing pose`, arms clear of torso/cloak) so rigging and animation do not deform.
- **Match the downstream workflow chain** (use exact tool names; do not fabricate balance/refund tools):
  - **Animated / playable character** (walk/run/jump/dance/combat/special-move) → `generate` (`hd_v3_5` for prototypes/tight budgets; `smart_mesh_p2` with `symmetry` on paid tiers with comfortable budget when production VRM/DCC quad topology or strict symmetry is needed) → `tripo_rig_model` → `tripo_list_motion_presets` (for preset clips) → `tripo_retarget_model` → `tripo_export_model` (baked mesh + `animations`).
  - **Mobile WebGL / mini-game / high-instance-count asset (`>= 10` on-screen copies)** → `hd_v3_1` / `hd_v3_5` → `tripo_smart_low_poly_model` (or triangle/quad retopology add-on; on `basic`, `hd_v2_5` + local `gltf-transform simplify`) → `tripo_export_model` (Meshopt GLB), targeting `<= 5k–15k` triangles per instanced mesh.
  - **Selective part retexture / edit on an existing Studio `model_id` (0 regeneration)** → `tripo_segment_model` (if unsegmented) → `tripo_get_model_asset` (inspect exact `part_names`) → `tripo_texture_model` (scoped to `part_names`) → `tripo_export_model`. Never call `tripo_text_to_model` or `tripo_image_to_model` to recreate an existing model.
  - **Local white-mesh import → texture / rig / animate → DCC export (0 regeneration)** → `tripo_create_model_upload_grant` → HTTP PUT raw bytes → `tripo_import_model` → `tripo_texture_model` → `tripo_rig_model` → `tripo_list_motion_presets` → `tripo_retarget_model` → `tripo_export_model` (`fbx` with `fbx_preset: blender` & `texture_packaging: embedded` for Blender). Never discard the user's local mesh to regenerate from scratch.
  - **Single concept image needing accurate 4-sided vehicle/product silhouette** (paid tier) → `tripo_generate_multiview_images` (verify direction mapping via `tripo_get_image_asset`) → `tripo_multiview_to_model` → `tripo_export_model` (e.g., GLB + USDZ for web/iOS AR).
  - **Interactive exploded view / part-by-part callouts** (paid tier, e.g., anatomy/machinery) → `hd_v3_5` → `tripo_segment_model` → `tripo_get_model_asset` → `tripo_export_model`.
  - **3D-printable sculptural model** → `hd_v3_5` → `tripo_export_model` (STL/3MF), then scale to exact target mm height and flatten only the build-plate base in Blender/post-processing while preserving intentional sculptural openings (e.g., teeth gaps).
  - **Blender / Maya / VFX delivery** → export via `tripo_export_model` (`fbx` with `fbx_preset: blender` & `texture_packaging: embedded`, or verify/decode `EXT_meshopt_compression` on GLB).

## 4. Post-Import Normalization & Graceful Degradation

Every Tripo model integrated into a 3D scene **or exported back into a DCC pipeline (Blender / Maya / Unity / Unreal)** must explicitly enforce **all 4 normalization steps** in the loader or DCC import verification checklist (never omit scale, ground contact, or facing even for single-asset, image-to-3D, or import-then-export workflows):
1. **Explicit real-world scale**: Rescale bounding box to concrete metric/millimeter dimensions (e.g., character `1.65–1.78 m`, sports car `4.5 m`, anatomical heart `0.12 m`, figurine `100 mm`).
2. **Ground contact**: Shift pivot/offset so local `y_min = 0` (or `z_min = 0` in Blender Z-up) with zero floating or sinking.
3. **Consistent facing**: Align forward axis consistently (e.g., `+Z` in Three.js) across every scene asset.
4. **Format & runtime check**: Configure `MeshoptDecoder` / decode `EXT_meshopt_compression` for Blender if needed, verify embedded textures/armature on FBX handoffs, and enforce WebGL triangle/texture budgets (or watertight/manifold slicer checks for 3D printing).

### Failure recovery
If any MCP task in a batch fails, expires, or hits insufficient credits:
- Integrate all succeeded assets normally and halt further paid calls if balance is exhausted.
- Substitute a named, properly scaled placeholder proxy (matching collision bounds and triggers) for the failed asset so the prototype stays playable/runnable.
- Report the exact failed asset name, `task_id` (if assigned), safe error message, and top-up link (`https://studio.tripo3d.ai`) for insufficient credits; never fabricate balance/refund MCP tools or silently pretend a failed task succeeded.
