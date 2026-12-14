# Vibe 3D Router Eval Suite (v0.2)

An open, blinded **30-case** benchmark across **8 quadrants** for evaluating coding agents (e.g., GPT-6.3 Astra, Claude, Gemini) working with **Tripo Studio MCP** across games, Unity/Roblox workflows, iterative edits, web/AR showcases, Blender VFX, anatomy explainers, 3D printing, and adversarial edge cases.

## Quadrants (30 Cases)

| Quadrant | Cases | Focus |
| :--- | :--- | :--- |
| **Q1 · Mixed Game Routing** | `C01`–`C04`, `C19`–`C20` | Street racer, 5-gate instancing dedup, animated platformer, dark-fantasy Blender town, **Unity 30x oak forest instancing + rigged ranger**, **Roblox-style obby + mascot/weapon** |
| **Q2 · Negative Controls** | `C05`–`C08`, `C21`–`C22` | Boxy sci-fi corridor/robots, pure 2D roguelike, existing `.glb` reuse, 3D bar chart, **pure voxel block sandbox**, **multi-GLB local reuse with mandatory normalization** (all 0 Tripo generation calls) |
| **Q3 · 3D Printing & CAD** | `C09`–`C11`, `C23` | Coin-scaled crack diorama patch, 100mm figurine, exact-mm Skadis CAD tray, **Raspberry Pi 5 exact-mm electronics enclosure** (CAD negative controls) |
| **Q4 · Entitlements & Chains** | `C12`–`C14`, `C24` | Basic tier `<=100 cr` + `HD v2.5` export gate, full rig/retarget/baked-export chain, single-image four-view vehicle, **Basic quote-only "do not generate" guardrail (0 write tools)** |
| **Q5 · Non-Game Breakouts** | `C15`–`C16`, `C27` | Segmented anatomical heart exploded-view web app, Blender anime VFX shot, **e-commerce carved ceramic censer four-view + iOS AR USDZ** |
| **Q6 · Integration & Recovery** | `C17`–`C18`, `C30` | Multi-asset metric normalization (`y_min=0`, `+Z`, Meshopt/LOD), graceful failure fallback, **Starter 90 cr tight budget + mid-batch `insufficient_credits` recovery & no invented billing tools** |
| **Q7 · Iterative Edit & Reuse** | `C25`–`C26` | **Selective part retexture on existing Studio `model_id` (0 regeneration)**, **local white-mesh `.glb` import → PBR texture → rig → retarget → Blender FBX** |
| **Q8 · Adversarial & Anti-Overfit** | `C28`–`C29` | **Pushback against user "generate everything with Tripo" pressure**, **counter-overfitting Paid Max explicit `Smart Mesh P2` + 4K quad-topology request** |

## Usage

```bash
# Validate blinding constraints and schema integrity (30 cases)
bun eval/score.ts --validate

# Score a single structured run log
bun eval/score.ts --run eval/fixtures/smoke-arm-c-router.json

# Compare baseline vs candidate against the 5 pre-registered promotion gates (synthetic smoke fixtures)
bun eval/score.ts --baseline eval/fixtures/smoke-arm-b-official.json --candidate eval/fixtures/smoke-arm-c-router.json
```
