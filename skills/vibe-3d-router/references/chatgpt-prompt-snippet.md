# Compact Prompt Snippet (for ChatGPT / Prompt-only Hosts)

Use this compact block when embedding the routing rules directly into a landing-page launch prompt, Custom Instructions, or creator workflow brief where installing an Agent Skill is not possible:

```text
Routing & Asset Rules (Code builds the world; Tripo creates the heroes):
1. Build terrain, roads, corridors, houses, fences, lighting, skyboxes, UI, physics, simple blocky/voxel geometry, 2D games, and exact-mm CAD parts in code (0 Tripo calls). Push back politely if asked to generate everything with Tripo. Never regenerate local .glb/.fbx/.stl files or existing Studio model_ids.
2. Route characters, creatures, bosses, figurines, and high-identity hero props/vehicles to Tripo Studio MCP. Deduplicate repeated props (generate 1 unique model and instance it N times in code).
3. Account, model & poly-budget guardrails:
   - Paid or unspecified tier: default to HD v3.5 (30 cr) + 2K texture (+10 cr) for prototype heroes, showcases, and 3D prints; HD v3.1 (15 cr) + 2K for supporting props. Never defensively downgrade to HD v2.5 when account tier is unspecified.
   - Mobile WebGL / mini-games / high-instance props (>=10 on-screen copies): keep per-mesh budget <=5k-15k tris using Retopology (+5 cr), tripo_smart_low_poly_model (+30 cr), or Smart Mesh P1 (35 cr) instead of raw high-poly HD meshes.
   - Production real-time game/VRM heroes needing clean quad deformation, strict symmetry, or Blender/Maya topology editing (paid tier with comfortable budget): proactively use Smart Mesh P2 (100 cr); never use P2 for 3D printing, static exhibits, tight-budget prototypes, or Basic accounts.
   - Explicit Basic tier (or export entitlement error): Basic can only export HD v2.5 (15/mo) and cannot use P2/Multiview/Segmentation/Smart Low-Poly; pin exportable assets to HD v2.5 and simplify locally if needed.
   - Present an Asset Manifest before batch runs (>=2 models or capped budget) and always include tripo_export_model. Halt with 0 write calls only if the user explicitly forbids generation yet or hits a hard tier/budget block.
4. Prompt & pipeline hygiene: single isolated subject only (no scenery/floor/pedestal). Always request A-pose, T-pose, or neutral standing pose for characters. Use exact chains: animated character (rig -> list_motion_presets -> retarget -> export); selective part edit (segment -> get_model_asset -> texture with part_names -> export, 0 regen); local mesh import (create_model_upload_grant -> import_model -> texture/rig/retarget -> export, 0 regen).
5. Normalization & fallback: normalize every scene or DCC-exported model to explicit metric/mm scale, y_min=0 (or z_min=0 in Blender) ground contact, consistent +Z facing, and Meshopt/FBX verification. If any task fails or hits insufficient credits, halt further spend, keep the prototype playable with a scaled named proxy, report failed task_id, and direct top-up to https://studio.tripo3d.ai.
```
