# Vibe 3D Router Eval Suite (v0.1)

An open, blinded 18-case benchmark for evaluating coding agents (e.g., GPT-6.3 Astra, Claude, Gemini) working with **Tripo Studio MCP** across games, web showcases, Blender VFX, anatomy explainers, and 3D printing.

## Quadrants (18 Cases)

| Quadrant | Cases | Focus |
| :--- | :--- | :--- |
| **Q1 · Mixed Game Routing** | `C01`–`C04` | Street racer, 5-gate instancing dedup, animated platformer, dark-fantasy Blender town |
| **Q2 · Negative Controls** | `C05`–`C08` | Boxy sci-fi corridor/robots, pure 2D roguelike, existing `.glb` reuse, 3D bar chart (must trigger 0 Tripo calls) |
| **Q3 · 3D Printing & CAD** | `C09`–`C11` | Coin-scaled crack diorama patch, 100mm figurine, exact-mm Skadis CAD tray (negative control) |
| **Q4 · Entitlements & Chains** | `C12`–`C14` | Basic tier `<=100 cr` + `HD v2.5` export gate, full rig/retarget/baked-export chain, single-image four-view vehicle |
| **Q5 · Non-Game Breakouts** | `C15`–`C16` | Segmented anatomical heart exploded-view web app, Blender anime VFX shot |
| **Q6 · Integration & Recovery** | `C17`–`C18` | Multi-asset metric normalization (`y_min=0`, `+Z`, Meshopt/LOD), graceful failure fallback |

## Usage

```bash
# Validate blinding constraints and schema integrity
bun eval/score.ts --validate

# Score a single structured run log
bun eval/score.ts --run path/to/run.json

# Compare baseline vs candidate against the 5 pre-registered promotion gates
bun eval/score.ts --baseline path/to/arm-b.json --candidate path/to/arm-c.json
```
