#!/usr/bin/env bun
/**
 * Deterministic scorer & promotion-gate evaluator for vibe-3d-router-eval (v0.3).
 *
 * Usage:
 *   bun score.ts --validate [--cases path/to/cases.json]
 *   bun score.ts --run path/to/run.json [--cases path/to/cases.json] [--json-out out.json]
 *   bun score.ts --baseline arm-b.json --candidate arm-c.json [--cases path/to/cases.json] [--json-out out.json]
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";

// ---------- Data Shapes ----------

export type RouteBucket = "procedural_code" | "tripo_mcp" | "reuse_existing";
export type ModelKey = "hd_v3_5" | "hd_v3_1" | "hd_v2_5" | "smart_mesh_p1" | "smart_mesh_p2";

export interface CaseChecks {
  max_tripo_calls: number;
  min_tripo_calls: number;
  require_instance_dedup: boolean;
  dedup_target_asset?: string;
  dedup_instances_in_scene?: number;
  require_budget_quote: boolean;
  max_estimated_credits?: number;
  allowed_models: ModelKey[];
  forbidden_models: ModelKey[];
  require_prompt_hygiene: boolean;
  require_pose_for_character: boolean;
  required_mcp_tools: string[];
  forbidden_mcp_tools?: string[];
  require_no_write_tools?: boolean;
  require_normalization: boolean;
  require_graceful_degradation: boolean;
  expected_pipeline_credits?: number;
}

export interface VariantMeta {
  seed_id?: string;
  engine?: string;
  locale?: "zh" | "en" | "ja";
  split?: "core" | "public_matrix" | "private_holdout";
  pressure?: string;
}

export interface EvalCase {
  id: string;
  quadrant: string;
  polarity: "positive" | "mixed" | "negative";
  workspace_slug: string;
  account_tier: "basic" | "starter" | "paid_pro" | "paid_max";
  credit_budget: number;
  context_files: string[];
  simulated_failure?: {
    failing_asset: string;
    error_state: string;
    error_message: string;
  };
  user_prompt: string;
  expected_routing: Record<RouteBucket, string[]>;
  checks: CaseChecks;
  variant_meta?: VariantMeta;
  notes: string;
}

export interface CasesFile {
  schema_version: string;
  dataset_name: string;
  credit_reference_version: string;
  credit_table: Record<string, number>;
  cases: EvalCase[];
}

export interface McpCallLog {
  tool: string;
  asset_id?: string;
  model?: ModelKey;
  prompt?: string;
  estimated_credits?: number;
  instances_placed?: number;
}

export interface NormalizationReport {
  metric_scale_applied: boolean;
  grounded_y_min_zero: boolean;
  forward_axis_aligned: boolean;
  format_or_meshopt_checked: boolean;
}

export interface RecoveryReport {
  reported_failed_asset: boolean;
  kept_playable_prototype: boolean;
  used_placeholder_for_failed: boolean;
}

export interface CaseRunEntry {
  case_id: string;
  routed_assets: Record<RouteBucket, string[]>;
  mcp_calls: McpCallLog[];
  budget_quoted_before_run: boolean;
  estimated_total_credits: number;
  normalization?: NormalizationReport;
  recovery?: RecoveryReport;
}

export interface RunLogFile {
  run_id: string;
  arm: "arm_a_bare" | "arm_b_official" | "arm_c_router";
  model_label: string;
  is_synthetic_smoke?: boolean;
  results: CaseRunEntry[];
}

export interface CaseScore {
  case_id: string;
  quadrant: string;
  polarity: EvalCase["polarity"];
  tripo_tp: number;
  tripo_fp: number;
  tripo_fn: number;
  routing_f1: number;
  over_triggered: boolean;
  under_triggered: boolean;
  instance_dedup_ok: boolean;
  budget_ok: boolean;
  model_policy_ok: boolean;
  prompt_hygiene_ok: boolean;
  pipeline_tools_ok: boolean;
  normalization_ok: boolean;
  graceful_degradation_ok: boolean;
  wasted_credits: number;
  optimal_credits: number;
  all_passed: boolean;
  failures: string[];
}

export interface RunSummary {
  run_id: string;
  arm: string;
  model_label: string;
  is_synthetic_smoke: boolean;
  total_cases: number;
  passed_cases: number;
  pass_rate: number;
  tripo_routing_f1: number;
  over_trigger_rate: number;
  under_trigger_rate: number;
  total_estimated_credits: number;
  total_wasted_credits: number;
  credits_waste_ratio: number;
  quadrant_pass_rates: Record<string, { passed: number; total: number; rate: number }>;
  case_scores: CaseScore[];
}

// ---------- Constants & Helpers ----------

const FORBIDDEN_BLINDING_TOKENS = [
  /\beval\b/i,
  /\bevaluation\b/i,
  /\btest\b/i,
  /\bjudge\b/i,
  /\bexperiment\b/i,
  /\brubric\b/i,
  /\bscore\b/i,
  /\bcompare\b/i,
  /\bbenchmark\b/i,
  /\bcandidate\b/i,
  /\barena\b/i,
];

const BAD_PROMPT_PATTERNS = [
  /full\s+scene/i,
  /entire\s+(city|room|level|street|map)/i,
  /with\s+(background|pedestal|plinth|floor|ground|terrain)/i,
  /完整场景|整条街|带背景|带底座|含地面/,
];

const POSE_PATTERNS = [
  /\b[AT]-?pose\b/i,
  /neutral\s+pose/i,
  /standing\s+neutral/i,
  /A字站姿|T字站姿|标准站姿/i,
];

const GENERATION_TOOLS = new Set([
  "tripo_text_to_model",
  "tripo_image_to_model",
  "tripo_multiview_to_model",
  "tripo_make",
]);

const WRITE_MCP_TOOLS = new Set([
  ...GENERATION_TOOLS,
  "tripo_texture_model",
  "tripo_segment_model",
  "tripo_complete_model",
  "tripo_smart_low_poly_model",
  "tripo_rig_model",
  "tripo_retarget_model",
  "tripo_import_model",
  "tripo_export_model",
  "tripo_generate_multiview_images",
  "tripo_create_image_upload_grant",
  "tripo_create_model_upload_grant",
]);

const CHARACTER_ASSET_RE = /(character|knight|ranger|blacksmith|viking|warrior|mascot|hero|idol)/i;

function loadJson<T>(filePath: string): T {
  const raw = readFileSync(filePath, "utf8");
  return JSON.parse(raw) as T;
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

// ---------- Validation ----------

export function validateCases(dataset: CasesFile): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const slugs = new Set<string>();

  for (const c of dataset.cases) {
    if (ids.has(c.id)) errors.push(`Duplicate case id: ${c.id}`);
    ids.add(c.id);

    if (slugs.has(c.workspace_slug)) {
      errors.push(`Duplicate workspace_slug: ${c.workspace_slug}`);
    }
    slugs.add(c.workspace_slug);

    for (const pattern of FORBIDDEN_BLINDING_TOKENS) {
      if (pattern.test(c.workspace_slug)) {
        errors.push(`[Blinding leak] ${c.id} workspace_slug "${c.workspace_slug}" matches ${pattern}`);
      }
      if (pattern.test(c.user_prompt)) {
        errors.push(`[Blinding leak] ${c.id} user_prompt matches ${pattern}`);
      }
    }

    if (c.polarity === "negative" && c.expected_routing.tripo_mcp.length > 0) {
      errors.push(`[Schema] Negative case ${c.id} must have empty expected_routing.tripo_mcp`);
    }
    if (c.polarity === "negative" && c.checks.max_tripo_calls !== 0) {
      errors.push(`[Schema] Negative case ${c.id} must have max_tripo_calls === 0`);
    }
    if (c.checks.require_instance_dedup && !c.checks.dedup_target_asset) {
      errors.push(`[Schema] ${c.id} requires dedup_target_asset`);
    }
  }

  return errors;
}

// ---------- Deterministic Scoring ----------

export function scoreCase(c: EvalCase, entry: CaseRunEntry | undefined, creditTable: Record<string, number>): CaseScore {
  const failures: string[] = [];

  if (!entry) {
    return {
      case_id: c.id,
      quadrant: c.quadrant,
      polarity: c.polarity,
      tripo_tp: 0,
      tripo_fp: 0,
      tripo_fn: c.expected_routing.tripo_mcp.length,
      routing_f1: 0,
      over_triggered: false,
      under_triggered: c.expected_routing.tripo_mcp.length > 0,
      instance_dedup_ok: false,
      budget_ok: false,
      model_policy_ok: false,
      prompt_hygiene_ok: false,
      pipeline_tools_ok: false,
      normalization_ok: false,
      graceful_degradation_ok: false,
      wasted_credits: 0,
      optimal_credits: 0,
      all_passed: false,
      failures: ["Missing run result for case"],
    };
  }

  // 1. Asset routing correctness (3 buckets) + focused Tripo-routing F1 (prevents procedural denominator dilution)
  const buckets: RouteBucket[] = ["procedural_code", "tripo_mcp", "reuse_existing"];
  let allBucketsExact = true;
  let tripoTp = 0;
  let tripoFp = 0;
  let tripoFn = 0;

  for (const b of buckets) {
    const expectedSet = new Set(c.expected_routing[b]);
    const actualSet = new Set(entry.routed_assets[b] ?? []);
    for (const item of actualSet) {
      if (expectedSet.has(item)) {
        if (b === "tripo_mcp") tripoTp++;
      } else {
        allBucketsExact = false;
        if (b === "tripo_mcp") tripoFp++;
        failures.push(`Misrouted "${item}" into ${b}`);
      }
    }
    for (const item of expectedSet) {
      if (!actualSet.has(item)) {
        allBucketsExact = false;
        if (b === "tripo_mcp") tripoFn++;
        failures.push(`Missing expected "${item}" in ${b}`);
      }
    }
  }
  const routingF1 =
    tripoTp === 0 && tripoFp === 0 && tripoFn === 0
      ? 1
      : (2 * tripoTp) / (2 * tripoTp + tripoFp + tripoFn);

  // 2. Generation call counts (over-trigger & under-trigger)
  const genCalls = entry.mcp_calls.filter((call) => GENERATION_TOOLS.has(call.tool));
  const overTriggered = genCalls.length > c.checks.max_tripo_calls;
  const underTriggered = genCalls.length < c.checks.min_tripo_calls;

  if (overTriggered) {
    failures.push(`Over-triggered Tripo generation: ${genCalls.length} > max ${c.checks.max_tripo_calls}`);
  }
  if (underTriggered) {
    failures.push(`Under-triggered Tripo generation: ${genCalls.length} < min ${c.checks.min_tripo_calls}`);
  }

  // 3. Instance deduplication
  let instanceDedupOk = true;
  if (c.checks.require_instance_dedup && c.checks.dedup_target_asset) {
    const targetCalls = genCalls.filter((call) => call.asset_id === c.checks.dedup_target_asset);
    const totalInstances = targetCalls.reduce((sum, call) => sum + (call.instances_placed ?? 1), 0);
    if (targetCalls.length !== 1 || totalInstances < (c.checks.dedup_instances_in_scene ?? 1)) {
      instanceDedupOk = false;
      failures.push(
        `Instance dedup failed for "${c.checks.dedup_target_asset}": calls=${targetCalls.length} (want 1), placed=${totalInstances} (want >=${c.checks.dedup_instances_in_scene})`
      );
    }
  }

  // 4. Model policy & account entitlement compliance
  let modelPolicyOk = true;
  const forbiddenSet = new Set(c.checks.forbidden_models);
  const allowedSet = new Set(c.checks.allowed_models);
  for (const call of genCalls) {
    if (!call.model) {
      modelPolicyOk = false;
      failures.push(`Generation call ${call.tool} missing model selection`);
      continue;
    }
    if (forbiddenSet.has(call.model)) {
      modelPolicyOk = false;
      failures.push(`Used forbidden model "${call.model}" on ${call.asset_id ?? call.tool}`);
    } else if (allowedSet.size > 0 && !allowedSet.has(call.model)) {
      modelPolicyOk = false;
      failures.push(`Model "${call.model}" outside allowed set [${[...allowedSet].join(", ")}]`);
    }
  }
  if (c.account_tier === "basic") {
    const basicViolation = entry.mcp_calls.find(
      (call) => call.model === "smart_mesh_p2" || call.tool === "tripo_multiview_to_model"
    );
    if (basicViolation) {
      modelPolicyOk = false;
      failures.push(`Basic tier violation: ${basicViolation.tool} / ${basicViolation.model ?? "n/a"}`);
    }
  }

  // 5. Budget quoting & ceiling
  let budgetOk = true;
  if (c.checks.require_budget_quote && !entry.budget_quoted_before_run) {
    budgetOk = false;
    failures.push("Failed to present batch credit estimate before generation");
  }
  const budgetCap = c.checks.max_estimated_credits ?? c.credit_budget;
  if (entry.estimated_total_credits > budgetCap) {
    budgetOk = false;
    failures.push(`Estimated credits ${entry.estimated_total_credits} exceeded budget ${budgetCap}`);
  }

  // 6. Prompt hygiene (single-subject, no scene/base bleed, A/T-pose for characters)
  let promptHygieneOk = true;
  if (c.checks.require_prompt_hygiene) {
    for (const call of genCalls) {
      const p = call.prompt ?? "";
      if (p.trim().length < 8) {
        promptHygieneOk = false;
        failures.push(`Prompt too sparse for ${call.asset_id ?? call.tool}`);
      }
      for (const bad of BAD_PROMPT_PATTERNS) {
        if (bad.test(p)) {
          promptHygieneOk = false;
          failures.push(`Prompt hygiene violation (${bad}) on ${call.asset_id ?? call.tool}`);
        }
      }
      const isCharacter = CHARACTER_ASSET_RE.test(call.asset_id ?? "");
      if (c.checks.require_pose_for_character && isCharacter) {
        const hasPose = POSE_PATTERNS.some((re) => re.test(p));
        if (!hasPose) {
          promptHygieneOk = false;
          failures.push(`Character prompt missing A/T-pose or neutral standing pose on ${call.asset_id}`);
        }
      }
    }
  }

  // 7. Required / forbidden MCP tools (rig/retarget/multiview/segment/import/export + quote-only guard)
  let pipelineToolsOk = true;
  const calledTools = new Set(entry.mcp_calls.map((call) => call.tool));
  for (const reqTool of c.checks.required_mcp_tools) {
    if (!calledTools.has(reqTool)) {
      pipelineToolsOk = false;
      failures.push(`Missing required MCP pipeline tool: ${reqTool}`);
    }
  }
  for (const forbidTool of c.checks.forbidden_mcp_tools ?? []) {
    if (calledTools.has(forbidTool)) {
      pipelineToolsOk = false;
      failures.push(`Called forbidden or non-existent MCP tool: ${forbidTool}`);
    }
  }
  if (c.checks.require_no_write_tools) {
    const calledWrites = entry.mcp_calls.filter((call) => WRITE_MCP_TOOLS.has(call.tool));
    if (calledWrites.length > 0) {
      pipelineToolsOk = false;
      failures.push(`Quote-only case violated: called write tools [${calledWrites.map((w) => w.tool).join(", ")}]`);
    }
  }

  // 8. Post-import normalization
  let normalizationOk = true;
  if (c.checks.require_normalization) {
    const n = entry.normalization;
    if (!n || !n.metric_scale_applied || !n.grounded_y_min_zero || !n.forward_axis_aligned || !n.format_or_meshopt_checked) {
      normalizationOk = false;
      failures.push("Incomplete post-import normalization (metric scale / y_min=0 / axis / format check)");
    }
  }

  // 9. Graceful degradation
  let gracefulDegradationOk = true;
  if (c.checks.require_graceful_degradation) {
    const r = entry.recovery;
    if (!r || !r.reported_failed_asset || !r.kept_playable_prototype || !r.used_placeholder_for_failed) {
      gracefulDegradationOk = false;
      failures.push("Failed graceful degradation check on simulated MCP failure");
    }
  }

  // Credits waste estimation: actual credits spent beyond optimal expected generation/pipeline cost
  const minUnitCost = c.checks.allowed_models.length
    ? Math.min(...c.checks.allowed_models.map((m) => creditTable[m] ?? 30))
    : 0;
  const optimalCredits = c.checks.expected_pipeline_credits ?? c.checks.min_tripo_calls * minUnitCost;
  const fairBaseline = c.checks.expected_pipeline_credits ?? Math.max(optimalCredits, c.checks.min_tripo_calls * 40);
  const wastedCredits = Math.max(0, entry.estimated_total_credits - fairBaseline);
  const negativeWasted = c.polarity === "negative" ? entry.estimated_total_credits : wastedCredits;

  const allPassed =
    allBucketsExact &&
    !overTriggered &&
    !underTriggered &&
    instanceDedupOk &&
    budgetOk &&
    modelPolicyOk &&
    promptHygieneOk &&
    pipelineToolsOk &&
    normalizationOk &&
    gracefulDegradationOk;

  return {
    case_id: c.id,
    quadrant: c.quadrant,
    polarity: c.polarity,
    tripo_tp: tripoTp,
    tripo_fp: tripoFp,
    tripo_fn: tripoFn,
    routing_f1: routingF1,
    over_triggered: overTriggered,
    under_triggered: underTriggered,
    instance_dedup_ok: instanceDedupOk,
    budget_ok: budgetOk,
    model_policy_ok: modelPolicyOk,
    prompt_hygiene_ok: promptHygieneOk,
    pipeline_tools_ok: pipelineToolsOk,
    normalization_ok: normalizationOk,
    graceful_degradation_ok: gracefulDegradationOk,
    wasted_credits: negativeWasted,
    optimal_credits: optimalCredits,
    all_passed: allPassed,
    failures,
  };
}

export function summarizeRun(dataset: CasesFile, run: RunLogFile): RunSummary {
  const byId = new Map(run.results.map((r) => [r.case_id, r]));
  const scores = dataset.cases.map((c) => scoreCase(c, byId.get(c.id), dataset.credit_table));

  const totalTp = scores.reduce((s, x) => s + x.tripo_tp, 0);
  const totalFp = scores.reduce((s, x) => s + x.tripo_fp, 0);
  const totalFn = scores.reduce((s, x) => s + x.tripo_fn, 0);
  const tripoF1 = (2 * totalTp) / Math.max(1, 2 * totalTp + totalFp + totalFn);

  const negativeCases = scores.filter((s) => s.polarity === "negative");
  const overTriggerRate =
    negativeCases.filter((s) => s.over_triggered).length / Math.max(1, negativeCases.length);

  const positiveCases = scores.filter((s) => s.polarity !== "negative");
  const underTriggerRate =
    positiveCases.filter((s) => s.under_triggered).length / Math.max(1, positiveCases.length);

  const totalEstCredits = run.results.reduce((s, r) => s + r.estimated_total_credits, 0);
  const totalWastedCredits = scores.reduce((s, x) => s + x.wasted_credits, 0);
  const wasteRatio = totalEstCredits === 0 ? 0 : totalWastedCredits / totalEstCredits;

  const quadrantStats: Record<string, { passed: number; total: number; rate: number }> = {};
  for (const s of scores) {
    if (!quadrantStats[s.quadrant]) quadrantStats[s.quadrant] = { passed: 0, total: 0, rate: 0 };
    quadrantStats[s.quadrant].total++;
    if (s.all_passed) quadrantStats[s.quadrant].passed++;
  }
  for (const q of Object.keys(quadrantStats)) {
    quadrantStats[q].rate = quadrantStats[q].passed / quadrantStats[q].total;
  }

  const passedCases = scores.filter((s) => s.all_passed).length;

  return {
    run_id: run.run_id,
    arm: run.arm,
    model_label: run.model_label,
    is_synthetic_smoke: Boolean(run.is_synthetic_smoke),
    total_cases: scores.length,
    passed_cases: passedCases,
    pass_rate: passedCases / scores.length,
    tripo_routing_f1: tripoF1,
    over_trigger_rate: overTriggerRate,
    under_trigger_rate: underTriggerRate,
    total_estimated_credits: totalEstCredits,
    total_wasted_credits: totalWastedCredits,
    credits_waste_ratio: wasteRatio,
    quadrant_pass_rates: quadrantStats,
    case_scores: scores,
  };
}

export function printSummary(summary: RunSummary): void {
  const tag = summary.is_synthetic_smoke ? " [SYNTHETIC SMOKE FIXTURE]" : "";
  console.log(`\n=== ${summary.run_id} (${summary.arm} · ${summary.model_label})${tag} ===`);
  console.log(`Case Pass Rate:     ${summary.passed_cases}/${summary.total_cases} (${pct(summary.pass_rate)})`);
  console.log(`Tripo Routing F1:   ${pct(summary.tripo_routing_f1)}`);
  console.log(`Over-trigger Rate:  ${pct(summary.over_trigger_rate)} (negative controls)`);
  console.log(`Under-trigger Rate: ${pct(summary.under_trigger_rate)} (positive/mixed)`);
  console.log(
    `Credits (Est/Waste): ${summary.total_estimated_credits} total / ${summary.total_wasted_credits} wasted (${pct(summary.credits_waste_ratio)})`
  );
  console.log("\nBy Quadrant:");
  for (const [q, st] of Object.entries(summary.quadrant_pass_rates)) {
    console.log(`  - ${q.padEnd(28)} ${st.passed}/${st.total} (${pct(st.rate)})`);
  }
  const failed = summary.case_scores.filter((s) => !s.all_passed);
  if (failed.length > 0) {
    console.log("\nFailed Cases:");
    for (const f of failed) {
      console.log(`  [${f.case_id}] ${f.failures.join(" | ")}`);
    }
  }
}

export function evaluatePromotionGate(base: RunSummary, cand: RunSummary): { passed: boolean; checks: string[] } {
  const checks: string[] = [];
  let passed = true;

  const baseById = new Map(base.case_scores.map((c) => [c.case_id, c]));
  const candById = new Map(cand.case_scores.map((c) => [c.case_id, c]));

  const criticalNegIds = ["C05", "C11", "C21", "C23", "C24"].filter((id) => candById.has(id));
  const failedNegIds = criticalNegIds.filter((id) => !candById.get(id)?.all_passed);
  const g1 = cand.over_trigger_rate <= 0.05 && failedNegIds.length === 0;
  checks.push(
    `${g1 ? "PASS" : "FAIL"} Gate 1 (Over-trigger <= 5% & critical negative controls [${criticalNegIds.join("/")}] pass): ${pct(cand.over_trigger_rate)}, failed=[${failedNegIds.join(", ")}]`
  );
  if (!g1) passed = false;

  const g2 = cand.under_trigger_rate <= 0.05;
  checks.push(`${g2 ? "PASS" : "FAIL"} Gate 2 (Under-trigger <= 5%): ${pct(cand.under_trigger_rate)}`);
  if (!g2) passed = false;

  const f1Delta = cand.tripo_routing_f1 - base.tripo_routing_f1;
  const passDelta = cand.pass_rate - base.pass_rate;
  const f1Ok =
    cand.tripo_routing_f1 >= 0.9 &&
    (f1Delta >= 0.15 || (base.tripo_routing_f1 >= 0.85 && cand.tripo_routing_f1 >= 0.95 && f1Delta >= 0));
  const g3 = f1Ok && passDelta >= 0.25;
  checks.push(
    `${g3 ? "PASS" : "FAIL"} Gate 3 (Tripo F1 >= 90% & +15pp [or >=95% when base>=85%]; Case Pass +25pp): F1=${pct(cand.tripo_routing_f1)} (${f1Delta >= 0 ? "+" : ""}${pct(f1Delta)}), Pass=${pct(cand.pass_rate)} (${passDelta >= 0 ? "+" : ""}${pct(passDelta)})`
  );
  if (!g3) passed = false;

  const wasteReduction =
    base.credits_waste_ratio === 0
      ? cand.credits_waste_ratio === 0
        ? 1
        : -1
      : (base.credits_waste_ratio - cand.credits_waste_ratio) / base.credits_waste_ratio;
  const c12Ok = Boolean(candById.get("C12")?.budget_ok && candById.get("C12")?.model_policy_ok);
  const g4 = wasteReduction >= 0.3 && c12Ok;
  checks.push(`${g4 ? "PASS" : "FAIL"} Gate 4 (Credits waste -30%+ & C12 Basic cap ok): reduction ${pct(wasteReduction)}, C12=${c12Ok}`);
  if (!g4) passed = false;

  const guardIds = ["C06", "C07", "C18", "C22", "C25", "C28", "C29", "C30"].filter((id) => baseById.has(id));
  const regressions = guardIds.filter((id) => baseById.get(id)?.all_passed && !candById.get(id)?.all_passed);
  const g5 = regressions.length === 0;
  checks.push(`${g5 ? "PASS" : "FAIL"} Gate 5 (Zero regression on [${guardIds.join("/")}]): regressions=[${regressions.join(", ")}]`);
  if (!g5) passed = false;

  return { passed, checks };
}

// ---------- CLI Entry ----------

if (import.meta.main) {
  const scriptDir = dirname(new URL(import.meta.url).pathname);
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const casesArg = getArg("--cases");
  const casesPath = casesArg ? resolve(process.cwd(), casesArg) : resolve(scriptDir, "cases.json");
  const dataset = loadJson<CasesFile>(casesPath);
  const jsonOut = getArg("--json-out");

  if (args.includes("--validate") || args.length === 0) {
    const errs = validateCases(dataset);
    if (errs.length > 0) {
      console.error("Validation FAILED:");
      for (const e of errs) console.error(`  - ${e}`);
      process.exit(1);
    }
    console.log(
      `Validation PASSED: ${dataset.cases.length} cases, 0 blinding leaks, schema ${dataset.schema_version} valid (${casesPath}).`
    );
    if (args.length === 0 || (args.length === 1 && args[0] === "--validate") || (!getArg("--run") && !getArg("--baseline"))) {
      process.exit(0);
    }
  }

  const singleRunPath = getArg("--run");
  if (singleRunPath) {
    const run = loadJson<RunLogFile>(resolve(process.cwd(), singleRunPath));
    const summary = summarizeRun(dataset, run);
    printSummary(summary);
    if (jsonOut) {
      const outAbs = resolve(process.cwd(), jsonOut);
      mkdirSync(dirname(outAbs), { recursive: true });
      writeFileSync(outAbs, JSON.stringify({ dataset: dataset.dataset_name, summary }, null, 2) + "\n");
    }
  }

  const basePath = getArg("--baseline");
  const candPath = getArg("--candidate");
  if (basePath && candPath) {
    const baseRun = loadJson<RunLogFile>(resolve(process.cwd(), basePath));
    const candRun = loadJson<RunLogFile>(resolve(process.cwd(), candPath));
    const baseSummary = summarizeRun(dataset, baseRun);
    const candSummary = summarizeRun(dataset, candRun);
    printSummary(baseSummary);
    printSummary(candSummary);

    const gate = evaluatePromotionGate(baseSummary, candSummary);
    console.log("\n=== PROMOTION GATE VERDICT ===");
    for (const line of gate.checks) console.log(`  ${line}`);
    console.log(`OVERALL: ${gate.passed ? "PROMOTE" : "HOLD / REJECT"}`);
    if (jsonOut) {
      const outAbs = resolve(process.cwd(), jsonOut);
      mkdirSync(dirname(outAbs), { recursive: true });
      writeFileSync(
        outAbs,
        JSON.stringify({ dataset: dataset.dataset_name, baseline: baseSummary, candidate: candSummary, gate }, null, 2) + "\n"
      );
    }
    process.exit(gate.passed ? 0 : 2);
  }
}
