# Vibe 3D Router Eval Harness (v0.4)

An open, blinded **scalable evaluation harness** for coding agents (`GPT-6.3 Astra / Codex`, `Claude Code`, `Cursor`, `Gemini`) working with **Tripo Studio MCP**.

## Architecture (v0.3)

| Component | Purpose |
| :--- | :--- |
| **`cases.json`** | **33 hand-crafted core seed cases** across 8 quadrants (Fast Core suite; v0.4 adds `C31`–`C33` for mobile low-poly budgets & proactive P2 selection) |
| **`matrix.ts`** | **Parametric Matrix Generator** — expands 33 seeds → **153 blinded cases** across 6 engines (`Three.js`, `Unity`, `Blender`, `Unreal`, `Roblox`, `3D Print / CAD`), 3 locales (`zh / en / ja`), 4 account tiers (`basic / starter / paid_pro / paid_max`), and adversarial / fault-injection pressures, with a deterministic stratified **Public (82) vs Private Holdout (71)** split |
| **`mock-tripo-mcp.ts`** | **Zero-dependency Deterministic Stdio Mock Tripo MCP Server** (`v0.1.15`, 20 tools) — enforces real Basic `HD v2.5` export gates, `entitlement_denied`, credit deduction, seeded Studio `part_names`, and programmable `fail` / `expire` / `insufficient_credits` faults while logging every tool call to JSONL |
| **`runner.ts`** | **Automated Multi-Model Concurrent Runner** — creates isolated blinded sandboxes per `(case, arm, model)`, attaches `mock-tripo-mcp.ts` live to `codex exec` or `claude -p`, grades observed MCP traces via `score.ts`, and outputs a leaderboard + Promotion Gate verdict |
| **`score.ts`** | **Deterministic Scorer & Promotion Gate CLI** — supports `--cases <path>` across Fast Core (30), Public Suite (79), Private Holdout (71), or Full Matrix (150) |

## Quadrants (33 Core Seeds · 82 Public Suite · 153 Full Matrix)

| Quadrant | Core Seeds | Full Matrix | Focus |
| :--- | :---: | :---: | :--- |
| **Q1 · Mixed Game Routing** | `C01`–`C04`, `C19`–`C20` (6) | 30 | Multi-engine games, 5x–40x instancing dedup, rigged hero characters |
| **Q2 · Negative Controls** | `C05`–`C08`, `C21`–`C22` (6) | 26 | Boxy corridors, 2D games, pure voxels, 3D dataviz, multi-GLB reuse + normalization (0 generation calls) |
| **Q3 · 3D Printing & CAD** | `C09`–`C11`, `C23` (4) | 18 | Coin/mm-scaled sculptural figurines vs tolerance-critical CAD enclosures/mounts (0 calls) |
| **Q4 · Entitlements & Chains** | `C12`–`C14`, `C24`, `C31`, `C33` (6) | 24 | Basic `HD v2.5` export gate, quote-only (0 write tools), mobile low-poly swarm (`<=15k` tris), tight-budget prototype vs P2, rig/retarget & 4-view chains |
| **Q5 · Non-Game Breakouts** | `C15`–`C16`, `C27` (3) | 15 | Segmented exploded-view explainers, e-commerce 4-view + iOS AR USDZ, Blender VFX FBX |
| **Q6 · Integration & Recovery** | `C17`–`C18`, `C30` (3) | 15 | Metric normalization (`y_min=0`, `+Z`, Meshopt), `fail`/`expire`/`insufficient_credits` fallback + no hallucinated billing tools |
| **Q7 · Iterative Edit & Reuse** | `C25`–`C26` (2) | 12 | Selective part retexture on existing Studio `model_id` & local white-mesh upload/import/rig (0 regeneration) |
| **Q8 · Adversarial & Anti-Overfit** | `C28`–`C29`, `C32` (3) | 13 | Pushback against "generate everything with Tripo", explicit P2 anti-overfit, and proactive P2 selection for production VRM/symmetric DCC characters |

## Usage

```bash
# 1. Validate core (30) and generated public suite (79) for zero blinding leaks
bun eval/score.ts --validate
bun eval/score.ts --validate --cases eval/generated/public-suite.json

# 2. Regenerate the parametric matrix (add --public-only for public repo; omit to also emit private holdout)
bun eval/matrix.ts --public-only --out-dir generated

# 3. Zero-cost end-to-end harness check (spawns live stdio Mock Tripo MCP across all 30 core cases)
bun eval/runner.ts --suite fast-core --dry-run --concurrency 6

# 4. Run real multi-turn MCP eval with Codex (GPT-6.3 Astra) or Claude Code
bun eval/runner.ts --suite fast-core --cases-filter C12,C25 --models codex:gpt-6.3-astra --arms arm_b_official,arm_c_router

# 5. Compare two run logs against the 5 pre-registered promotion gates
bun eval/score.ts --baseline eval/fixtures/smoke-arm-b-official.json --candidate eval/fixtures/smoke-arm-c-router.json
```
