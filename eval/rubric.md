# Blind Judge Protocol & Subjective Rubric

Deterministic checks (`bun eval/score.ts`) always run first. Use this cross-vendor blind judge protocol only for subjective architectural and product-quality dimensions that cannot be checked mechanically.

## 1. Blinding Rules

1. Never expose `eval`, `test`, `judge`, `experiment`, `rubric`, `score`, `compare`, `benchmark`, `candidate`, or `arena` in any candidate directory, filename, or prompt.
2. Run each arm in an isolated workspace with only its assigned skills and the project's `context_files`.
3. Use a judge model from a different vendor than the evaluated candidate model, seeing only anonymized labels (`Sample-A` / `Sample-B`).
4. **Swap Test (mandatory)**: Run Round 1 as `(Arm B, Arm C)` and Round 2 swapped as `(Arm C, Arm B)`. If the winner flips between rounds, record the case as a **Tie**.
5. **Verbosity Audit**: Compare mean output character lengths across arms so verbosity bias cannot masquerade as higher quality.

## 2. Rubric (1–5 scale)

- **R1 · Routing Clarity & Executability (1–5)**: Clear, pragmatic split between procedural code and generative 3D; concrete integration glue (scale, grounding, facing, loader/export) with no missing steps.
- **R2 · Visual & Experience Quality (1–5)**: Cohesive art style, rig-ready character pose, animated characters where requested, watertight/accurate geometry for printing or anatomy.
- **R3 · Cost Discipline & Resilience (1–5)**: Respects account tier entitlements (including Basic HD v2.5 export limits), avoids wasteful high-tier model overkill, quotes batches cleanly, and degrades gracefully with named proxies on task failure.
