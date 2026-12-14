# Compact Prompt Snippet (for ChatGPT / Prompt-only Hosts)

Use this compact block when embedding the routing rules directly into a landing-page launch prompt, Custom Instructions, or creator workflow brief where installing an Agent Skill is not possible:

```text
Routing & Asset Rules (Code builds the world; Tripo creates the heroes):
1. Build terrain, roads, corridors, lighting, skyboxes, UI, physics, simple blocky geometry, 2D games, and exact-mm CAD parts in code (0 Tripo calls). Never regenerate local .glb/.fbx/.stl files already in the workspace.
2. Route characters, creatures, bosses, figurines, and high-identity hero props/vehicles to Tripo Studio MCP. Deduplicate repeated props (generate 1 unique model and instance it N times in code).
3. Account & model guardrails:
   - Paid tier: default to HD v3.5 (30 cr) + 2K texture (+10 cr) for heroes, HD v3.1 (15 cr) + 2K for supporting props. Avoid Smart Mesh P2 (100 cr) unless explicitly requested.
   - Basic tier: Basic accounts can only export HD v2.5 (15/mo) and cannot use P2/Multiview/Segmentation; pin exportable assets to HD v2.5.
   - Quote estimated batch credits before generating >=2 unique models, and always include tripo_export_model.
4. Prompt & pipeline hygiene: single isolated subject only (no scenery/floor/pedestal). Always request A-pose or T-pose for characters. For playable/animated characters, run rig -> list_motion_presets -> retarget -> baked export.
5. Normalization & fallback: normalize every imported model to explicit metric/mm scale, y_min=0 ground contact, consistent +Z facing, and Meshopt/Blender compatibility. If any asset task fails, keep the prototype playable with a scaled named proxy and report the failed task_id.
```
