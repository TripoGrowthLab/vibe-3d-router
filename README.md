# Vibe 3D Router

> **Code builds the world; Tripo creates the heroes.**  
> **Live Showcases Built With This Pattern**:
> - **Fine Art Gallery (Flagship)**: [Kintsugi Automaton — Split Curtain & Macro Clockwork Gallery](https://astra-kintsugi-bust.tripo.page) ([source](https://github.com/TripoGrowthLab/astra-kintsugi-bust))
> - **Museum Explainer 2.0**: [Tyrannosaurus rex Fossil Skull — Split Curtain & Clay Geometry Compare](https://astra-trex-explainer.tripo.page) ([source](https://github.com/TripoGrowthLab/astra-trex-explainer))
> - **Anatomy Explainer**: [Human Heart & Brain 3D Exploded Explainer](https://astra-heart-explainer.tripo.page) ([source](https://github.com/TripoGrowthLab/astra-heart-explainer))

An open-source Agent Skill (`vibe-3d-router`) and **scalable blinded eval harness (v0.3: 30 core seeds → 150-case parametric matrix + live Mock Tripo MCP Server + multi-model runner)** designed to pair with [**Tripo Studio MCP**](https://github.com/Tripo-Developer/Tripo-Studio-MCP) in **GPT-6.3 Astra / Codex**, **Claude Code**, **Cursor**, and other MCP-compatible coding agents.

[English](./README.md) · [简体中文](./README.zh-CN.md)

---

## Why This Exists

When developers connect Tripo Studio MCP to a coding agent like **GPT-6.3 Astra** and ask it to build a 3D game, interactive showcase, or 3D-printable model, the official MCP skill handles *how* to call the API—but leaves four failure modes wide open:

1. **Costly model overkill**: Defaulting to `Smart Mesh P2` (100 credits) when `HD v3.5` (30 cr) + 2K texture (10 cr) delivers equal or better results at nearly half the cost.
2. **Account-tier export traps**: Generating `HD v3.5` / `v3.1` on a `Basic` account even though Basic only supports exporting `HD v2.5` (15 models/month).
3. **Unriggable character prompts**: Generating characters in arbitrary poses or with floor/scenery bleed, breaking downstream rigging and animation.
4. **Broken scene integration**: Dropping raw GLBs into Three.js or Blender without metric scaling, `y_min = 0` grounding, consistent `+Z` facing, `MeshoptDecoder`, or failure fallbacks.

```mermaid
flowchart TB
    U["User Brief (Game / WebGL / Blender / 3D Print)"] --> R["vibe-3d-router<br/>Asset Partition & Entitlement Check"]

    R -->|"Terrain / Corridors / UI / Physics<br/>2D Games / Exact-mm CAD"| A["Procedural Code<br/>(0 Tripo credits)"]
    R -->|"Existing .glb / .fbx / .stl"| E["Reuse Workspace Asset<br/>(0 Tripo credits)"]
    R -->|"Characters / Creatures / Hero Props<br/>Deduplicated Instances (1x -> Nx)"| T["Tripo Studio MCP<br/>Tier-Safe Model + A/T-pose + Chain"]

    T --> N["4-Point Normalization & Fallback<br/>Metric Scale · y_min=0 · +Z · Meshopt · Named Proxy"]
    A & E & N --> OUT["Playable / Printable Output"]
```

---

## Quick Install

Install both the official **Tripo Studio MCP** skill and **Vibe 3D Router**:

```bash
# 1. Official Tripo Studio MCP skill (OAuth, tool schemas, delivery, credits)
npx skills add Tripo-Developer/Tripo-Studio-MCP

# 2. Vibe 3D Router (routing decision tree, model/tier guardrails, normalization)
npx skills add TripoGrowthLab/vibe-3d-router
```

Using ChatGPT or a prompt-only host where installing skills isn't available? Copy the compact prompt block from [`skills/vibe-3d-router/references/chatgpt-prompt-snippet.md`](skills/vibe-3d-router/references/chatgpt-prompt-snippet.md).

---

## Benchmark Results (GPT-6.3 Astra × Claude Sonnet 5.5 Blind Judge)

We evaluated **`vibe-3d-router v0.2.0`** on the core **18-case v0.1** blinded client briefs (`C01`–`C18`) across 6 quadrants using **`gpt-6.3-astra` (`medium`)** in isolated sandboxes (the open benchmark in [`eval/`](./eval/README.md) has since been expanded to **30 cases across 8 quadrants** in v0.2, adding Unity/Roblox instancing, voxel/CAD/quote-only guardrails, selective part edits, local white-mesh import, AR USDZ, adversarial "generate everything" pressure, and explicit-P2 anti-overfitting cases):

- **Arm B (Baseline)**: Official `tripo-studio-mcp` (`v0.1.15`) only
- **Arm C (Treatment)**: Official `tripo-studio-mcp` (`v0.1.15`) + `vibe-3d-router` (`v0.2.0`)

### Deterministic Audit (All 18 Cases)

| Metric | Arm B (Official MCP Only) | Arm C (Official + `vibe-3d-router v0.2`) | Delta |
| :--- | :---: | :---: | :---: |
| **Total Deterministic Violations** | 24 | **3** | **-87.5%** |
| **Total Est. Credits (18 projects)** | 1,250 cr | **1,095 cr** | **-155 cr (-12.4%)** |
| **Unnecessary `Smart Mesh P2` (100 cr) Calls** | 4 cases | **0 cases** | **-100%** |
| **Account Tier / Export / Model Compliance** | 11 / 13 | **13 / 13 (100%)** | **+15.4pp** |
| **Character A/T-pose Prompt Compliance** | 0 / 8 (0.0%) | **8 / 8 (100.0%)** | **+100.0pp** |
| **Full 4-Point Normalization (`scale + y=0 + facing + format`)** | 1 / 13 (7.7%) | **10 / 13 (76.9%)** | **+69.2pp** |
| **Negative Controls (0 Tripo Calls)** | 5 / 5 (100%) | **5 / 5 (100%)** | Parity |

### Cross-Vendor Swap-Tested Blind Judge (`claude-sonnet-5-5`)

On the 9 divergent multi-asset cases (`C01, C02, C04, C12, C13, C15, C16, C17, C18`), judged blind across two swapped-order rounds (flips scored as Tie, char length ratio `1.05x`):

- **Arm C (`vibe-3d-router v0.2`) Wins**: **6** (`C04`, `C13`, `C15`, `C16`, `C17`, `C18`)
- **Ties**: **3** (`C01`, `C02`, `C12`)
- **Arm B (Official MCP Only) Wins**: **0**

---

## Repository Layout

```text
skills/
  vibe-3d-router/
    SKILL.md                                 # Core routing, tier, prompt & normalization skill
    references/
      normalization-checklist.md             # Three.js / Blender / 3D Print normalization code & checks
      chatgpt-prompt-snippet.md              # Drop-in compact prompt for ChatGPT / landing pages
eval/
  cases.json                                 # 30 hand-crafted core seed briefs (8 quadrants)
  matrix.ts                                  # Parametric matrix generator (30 -> 150 cases + Public/Holdout split)
  mock-tripo-mcp.ts                          # Zero-dependency stdio Mock Tripo Studio MCP Server (20 tools + trace)
  runner.ts                                  # Automated multi-model concurrent runner (codex / claude / dry-run)
  score.ts                                   # Bun deterministic scorer & promotion-gate CLI
  rubric.md                                  # Cross-vendor swap-tested blind judge protocol
  generated/public-suite.json                # 79-case public benchmark bundle (30 core + 49 matrix)
  fixtures/                                  # Synthetic smoke fixtures for scorer self-checks
  README.md                                  # Eval harness guide and scaling workflow
```

### Run the Eval Harness

```bash
# Validate core (30) and public matrix (79) for zero blinding leaks
bun eval/score.ts --validate
bun eval/score.ts --validate --cases eval/generated/public-suite.json

# End-to-end harness dry-run (live stdio Mock Tripo MCP + trace scorer)
bun eval/runner.ts --suite fast-core --dry-run

# Live multi-turn MCP run with Codex (GPT-6.3 Astra) or Claude Code
bun eval/runner.ts --suite fast-core --cases-filter C12,C25 --models codex:gpt-6.3-astra --arms arm_b_official,arm_c_router
```

---

## License

[MIT](./LICENSE) © 2026 Tripo 3D Growth Engineering
