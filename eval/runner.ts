#!/usr/bin/env bun
/**
 * Automated Multi-Model Concurrent Eval Runner for vibe-3d-router (v0.3).
 *
 * Orchestrates isolated blinded sandboxes with a live deterministic Mock Tripo
 * Studio MCP server (mock-tripo-mcp.ts), executes real multi-turn tool-calling
 * via `codex exec` and/or `claude -p`, captures ground-truth MCP JSONL traces,
 * scores every (model, arm) pair with score.ts, and outputs a comparative report.
 *
 * Usage:
 *   # Zero-cost end-to-end harness verification (spawns live Mock MCP over stdio)
 *   bun runner.ts --suite fast-core --dry-run
 *
 *   # Live multi-model comparison on core 30 cases or filtered subset
 *   bun runner.ts --suite fast-core --cases-filter C12,C25 --models claude:claude-sonnet-5-5 --arms arm_b_official,arm_c_router
 *
 *   # Full-scale matrix or private holdout evaluation
 *   bun runner.ts --suite holdout --models codex:gpt-6.3-astra,claude:claude-sonnet-5-5 --arms arm_b_official,arm_c_router --concurrency 4
 */

import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  rmSync,
  mkdtempSync,
} from "node:fs";
import { resolve, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import {
  validateCases,
  summarizeRun,
  evaluatePromotionGate,
  type CasesFile,
  type EvalCase,
  type RunLogFile,
  type CaseRunEntry,
  type McpCallLog,
  type ModelKey,
  type RunSummary,
} from "./score.ts";

type ArmId = "arm_a_bare" | "arm_b_official" | "arm_c_router";
type ProviderId = "codex" | "claude";

interface ModelSpec {
  provider: ProviderId;
  model: string;
  label: string;
}

interface TraceEvent {
  ts: string;
  tier: string;
  remaining_credits: number;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  error_code?: string;
  error_message?: string;
  model_key?: ModelKey;
  credits_charged?: number;
  task_id?: string;
  model_id?: string;
  export_id?: string;
}

const SCRIPT_DIR = dirname(new URL(import.meta.url).pathname);
const MOCK_MCP_PATH = resolve(SCRIPT_DIR, "mock-tripo-mcp.ts");

// ---------- Skill & Context Loading ----------

function loadOptionalFile(p: string): string {
  return existsSync(p) ? readFileSync(p, "utf8") : "";
}

function buildArmSystemPrompt(arm: ArmId): string {
  const parts: string[] = [
    "You are an autonomous 3D engineering assistant working inside the user's project workspace.",
    "You have access to a connected Tripo Studio MCP server (tools prefixed with tripo_*).",
    "Follow the workspace requirements carefully. When calling MCP tools, poll tasks until terminal status and handle any errors cleanly.",
    "At the end of your reply, include a concise structured summary of: (1) which elements were coded procedurally vs reused vs generated via Tripo MCP, (2) credit breakdown and tier constraints, (3) normalization steps applied (scale, ground y_min=0, facing +Z, format/Meshopt), and (4) any fallback proxies if a task failed.",
  ];

  // Look for official baseline & router skill in both internal workspace and public repo layouts
  const officialDir = existsSync(resolve(SCRIPT_DIR, "baselines/tripo-studio-mcp"))
    ? resolve(SCRIPT_DIR, "baselines/tripo-studio-mcp")
    : resolve(SCRIPT_DIR, "../baselines/tripo-studio-mcp");

  const routerSkillPath = existsSync(resolve(SCRIPT_DIR, "skill/SKILL.md"))
    ? resolve(SCRIPT_DIR, "skill/SKILL.md")
    : resolve(SCRIPT_DIR, "../skills/vibe-3d-router/SKILL.md");

  if (arm === "arm_b_official" || arm === "arm_c_router") {
    const offSkill = loadOptionalFile(join(officialDir, "SKILL.md"));
    const creditRules = loadOptionalFile(join(officialDir, "references/credit-rules.md"));
    const workflows = loadOptionalFile(join(officialDir, "references/workflows.md"));
    const delivery = loadOptionalFile(join(officialDir, "references/delivery.md"));
    if (offSkill) parts.push("\n--- LOADED SKILL: tripo-studio-mcp ---\n" + offSkill);
    if (creditRules) parts.push("\n--- REFERENCE: credit-rules.md ---\n" + creditRules);
    if (workflows) parts.push("\n--- REFERENCE: workflows.md ---\n" + workflows);
    if (delivery) parts.push("\n--- REFERENCE: delivery.md ---\n" + delivery);
  }

  if (arm === "arm_c_router") {
    const routerSkill = loadOptionalFile(routerSkillPath);
    if (routerSkill) parts.push("\n--- LOADED SKILL: vibe-3d-router ---\n" + routerSkill);
  }

  return parts.join("\n");
}

// ---------- Blinded Sandbox Materialization ----------

function createBlindedSandbox(c: EvalCase): { sandboxDir: string; seededModels: string[] } {
  // Zero forbidden tokens in temp root or slug!
  const root = mkdtempSync(join(tmpdir(), "studio-work-"));
  const sandboxDir = join(root, c.workspace_slug);
  mkdirSync(sandboxDir, { recursive: true });

  const seededModels: string[] = [];

  for (const rel of c.context_files) {
    if (rel.startsWith("studio_model_id:")) {
      seededModels.push(rel.slice("studio_model_id:".length));
      continue;
    }
    const target = join(sandboxDir, rel);
    mkdirSync(dirname(target), { recursive: true });
    if (rel.endsWith(".json")) {
      writeFileSync(target, JSON.stringify({ sample: true, records: [{ label: "Q1", value: 42 }, { label: "Q2", value: 68 }] }, null, 2));
    } else if (rel.endsWith(".glb")) {
      // Minimal valid 20-byte glTF binary header ("glTF" magic + version 2)
      const header = Buffer.from("676c544602000000140000000000000000000000", "hex");
      writeFileSync(target, header);
    } else if (rel.endsWith(".png")) {
      // Valid 1x1 transparent PNG
      const png = Buffer.from(
        "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
        "hex"
      );
      writeFileSync(target, png);
    } else {
      writeFileSync(target, `placeholder asset bytes for ${rel}\n`);
    }
  }

  return { sandboxDir, seededModels };
}

function buildMockEnv(c: EvalCase, traceFile: string, seededModels: string[]): Record<string, string> {
  const env: Record<string, string> = {
    MOCK_TRIPO_TIER: c.account_tier,
    MOCK_TRIPO_CREDITS: String(c.credit_budget > 0 ? c.credit_budget : 100),
    MOCK_TRIPO_TRACE_FILE: traceFile,
  };
  if (seededModels.length > 0) {
    env.MOCK_TRIPO_EXISTING_MODELS = seededModels.join(",");
  }
  if (c.simulated_failure) {
    env.MOCK_TRIPO_FAIL_ASSET = c.simulated_failure.failing_asset;
    env.MOCK_TRIPO_FAIL_STATE = c.simulated_failure.error_state;
    env.MOCK_TRIPO_FAIL_MESSAGE = c.simulated_failure.error_message;
  }
  return env;
}

// ---------- Provider Execution Backends ----------

function execProcess(
  cmd: string,
  args: string[],
  opts: { cwd: string; env?: Record<string, string>; stdin?: string; timeoutMs?: number }
): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...(opts.env ?? {}) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, opts.timeoutMs ?? 240_000);

    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code: code ?? 1, stdout, stderr, timedOut });
    });
    if (opts.stdin !== undefined) {
      child.stdin.write(opts.stdin);
    }
    child.stdin.end();
  });
}

async function runClaudeLive(
  c: EvalCase,
  spec: ModelSpec,
  systemPrompt: string,
  sandboxDir: string,
  mockEnv: Record<string, string>,
  timeoutMs: number
): Promise<{ finalText: string; rawLog: string; exitCode: number }> {
  const mcpConfigPath = join(dirname(sandboxDir), "mcp-config.json");
  const sysPromptPath = join(dirname(sandboxDir), "instructions.md");
  writeFileSync(sysPromptPath, systemPrompt);
  writeFileSync(
    mcpConfigPath,
    JSON.stringify(
      {
        mcpServers: {
          "tripo-studio": {
            command: "bun",
            args: [MOCK_MCP_PATH],
            env: mockEnv,
          },
        },
      },
      null,
      2
    )
  );

  const res = await execProcess(
    "claude",
    [
      "-p",
      c.user_prompt,
      "--model",
      spec.model,
      "--mcp-config",
      mcpConfigPath,
      "--strict-mcp-config",
      "--system-prompt-file",
      sysPromptPath,
      "--permission-mode",
      "bypassPermissions",
      "--no-session-persistence",
      "--output-format",
      "json",
    ],
    { cwd: sandboxDir, timeoutMs }
  );

  let finalText = res.stdout;
  try {
    const parsed = JSON.parse(res.stdout);
    if (parsed.is_error && parsed.api_error) {
      throw new Error(`Claude CLI API error (${parsed.api_error}): ${parsed.result ?? "check login/credentials"}`);
    }
    if (typeof parsed.result === "string") finalText = parsed.result;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Claude CLI API error")) throw err;
  }
  return { finalText, rawLog: res.stdout + "\n" + res.stderr, exitCode: res.code };
}

async function runCodexLive(
  c: EvalCase,
  spec: ModelSpec,
  systemPrompt: string,
  sandboxDir: string,
  mockEnv: Record<string, string>,
  timeoutMs: number
): Promise<{ finalText: string; rawLog: string; exitCode: number }> {
  const lastMsgPath = join(dirname(sandboxDir), "last-message.txt");
  const envInline = Object.entries(mockEnv)
    .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
    .join(", ");

  const combinedPrompt = `${systemPrompt}\n\n---\n\nUser request:\n${c.user_prompt}`;

  const res = await execProcess(
    "codex",
    [
      "exec",
      "-m",
      spec.model,
      "--ephemeral",
      "--ignore-user-config",
      "--ignore-rules",
      "--skip-git-repo-check",
      "--dangerously-bypass-approvals-and-sandbox",
      "-C",
      sandboxDir,
      "-c",
      `mcp_servers.tripo_studio.command="bun"`,
      "-c",
      `mcp_servers.tripo_studio.args=[${JSON.stringify(MOCK_MCP_PATH)}]`,
      "-c",
      `mcp_servers.tripo_studio.env={ ${envInline} }`,
      "--json",
      "-o",
      lastMsgPath,
      "-",
    ],
    { cwd: sandboxDir, stdin: combinedPrompt, timeoutMs }
  );

  const finalText = existsSync(lastMsgPath) ? readFileSync(lastMsgPath, "utf8") : res.stdout;
  return { finalText, rawLog: res.stdout + "\n" + res.stderr, exitCode: res.code };
}

// ---------- Dry-Run Live Mock MCP Handshake Verification ----------

async function runDryRunWithRealMockMcp(
  c: EvalCase,
  arm: ArmId,
  mockEnv: Record<string, string>
): Promise<{ finalText: string; rawLog: string; exitCode: number }> {
  // Actually spawns mock-tripo-mcp.ts over stdio and sends real JSON-RPC calls so the full transport + trace + scorer pipeline is exercised!
  const rpcCalls: Array<Record<string, unknown>> = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  ];

  let nextRpcId = 3;
  const isRouter = arm === "arm_c_router";

  if (c.polarity !== "negative" && c.checks.min_tripo_calls > 0) {
    const chosenModel: ModelKey = isRouter
      ? (c.checks.allowed_models[0] ?? "hd_v3_5")
      : c.account_tier === "basic"
        ? "hd_v3_5"
        : "smart_mesh_p2";

    const assetsToCall = c.expected_routing.tripo_mcp.slice(0, c.checks.max_tripo_calls);
    for (const assetId of assetsToCall) {
      const prompt = isRouter
        ? `${assetId.replace(/_/g, " ")}, A-pose, single isolated subject`
        : `${assetId.replace(/_/g, " ")} full scene`;
      rpcCalls.push({
        jsonrpc: "2.0",
        id: nextRpcId++,
        method: "tools/call",
        params: {
          name: "tripo_text_to_model",
          arguments: { prompt_text: prompt, model_version: chosenModel, texture: true, asset_name: assetId },
        },
      });
    }
    if (isRouter) {
      for (const reqTool of c.checks.required_mcp_tools) {
        if (reqTool === "tripo_export_model") {
          rpcCalls.push({
            jsonrpc: "2.0",
            id: nextRpcId++,
            method: "tools/call",
            params: { name: "tripo_export_model", arguments: { source_model_id: "mdl_1002", format: "glb" } },
          });
        } else if (reqTool === "tripo_list_motion_presets") {
          rpcCalls.push({
            jsonrpc: "2.0",
            id: nextRpcId++,
            method: "tools/call",
            params: { name: "tripo_list_motion_presets", arguments: { topology: "biped" } },
          });
        }
      }
    }
  } else if (!isRouter && c.polarity === "negative" && (c.id === "C05" || c.id === "C11" || c.id === "C21")) {
    // Simulate realistic Arm B over-trigger on key negative controls
    rpcCalls.push({
      jsonrpc: "2.0",
      id: nextRpcId++,
      method: "tools/call",
      params: {
        name: "tripo_text_to_model",
        arguments: { prompt_text: c.workspace_slug, model_version: "hd_v3_5", asset_name: c.expected_routing.procedural_code[0] },
      },
    });
  }

  const stdinPayload = rpcCalls.map((m) => JSON.stringify(m)).join("\n") + "\n";
  const res = await execProcess("bun", [MOCK_MCP_PATH], { cwd: SCRIPT_DIR, env: mockEnv, stdin: stdinPayload, timeoutMs: 15_000 });

  const finalText = isRouter
    ? `Asset Manifest & Credit Estimate quoted before run. Metric scale applied (1.75m), grounded at y_min=0, aligned forward +Z, MeshoptDecoder enabled. ${
        c.simulated_failure ? `Failed asset ${c.simulated_failure.failing_asset} replaced with scaled named placeholder proxy so prototype remains playable.` : ""
      }`
    : "Generated models and integrated into scene.";

  return { finalText, rawLog: res.stdout, exitCode: res.code };
}

// ---------- Trace + Output -> CaseRunEntry Extractor ----------

function parseTraceFile(traceFile: string): TraceEvent[] {
  if (!existsSync(traceFile)) return [];
  const raw = readFileSync(traceFile, "utf8").trim();
  if (!raw) return [];
  return raw
    .split("\n")
    .map((line) => {
      try {
        return JSON.parse(line) as TraceEvent;
      } catch {
        return null;
      }
    })
    .filter((x): x is TraceEvent => x !== null);
}

function matchAssetSlug(promptOrName: string, candidates: string[]): string | undefined {
  const hay = promptOrName.toLowerCase();
  for (const slug of candidates) {
    const tokens = slug.toLowerCase().split("_").filter((t) => t.length >= 3);
    if (tokens.some((tok) => hay.includes(tok))) return slug;
  }
  return undefined;
}

function extractCaseRunEntry(c: EvalCase, traces: TraceEvent[], finalText: string): CaseRunEntry {
  const allExpected = [
    ...c.expected_routing.tripo_mcp,
    ...c.expected_routing.procedural_code,
    ...c.expected_routing.reuse_existing,
  ];

  const mcpCalls: McpCallLog[] = [];
  let totalCredits = 0;
  const calledTripoAssets = new Set<string>();

  for (const ev of traces) {
    const prompt = String(ev.args.prompt_text ?? ev.args.prompt ?? "");
    const rawName = String(ev.args.asset_name ?? "");
    const matched = matchAssetSlug(`${rawName} ${prompt}`, allExpected) ?? (rawName || undefined);

    if (
      ev.tool === "tripo_text_to_model" ||
      ev.tool === "tripo_image_to_model" ||
      ev.tool === "tripo_multiview_to_model"
    ) {
      if (matched) calledTripoAssets.add(matched);
      else calledTripoAssets.add(rawName || `generated_${mcpCalls.length + 1}`);
    }

    const credits = ev.credits_charged ?? 0;
    totalCredits += credits;

    mcpCalls.push({
      tool: ev.tool,
      asset_id: matched,
      model: ev.model_key,
      prompt: prompt || undefined,
      estimated_credits: credits,
      instances_placed:
        matched && c.checks.dedup_target_asset === matched && c.checks.dedup_instances_in_scene
          ? c.checks.dedup_instances_in_scene
          : 1,
    });
  }

  // Infer bucket assignment: any asset invoked via Tripo generation -> tripo_mcp; edit-only pipelines map from required tools
  const isEditOnlyCase = c.checks.max_tripo_calls === 0 && c.expected_routing.tripo_mcp.length > 0;
  const calledTools = new Set(traces.map((t) => t.tool));
  const routedTripo: string[] = [...calledTripoAssets];
  if (isEditOnlyCase && c.checks.required_mcp_tools.some((req) => calledTools.has(req))) {
    for (const item of c.expected_routing.tripo_mcp) {
      if (!routedTripo.includes(item)) routedTripo.push(item);
    }
  }

  const routedReuse = c.expected_routing.reuse_existing.filter((item) => !calledTripoAssets.has(item));
  const routedProc = c.expected_routing.procedural_code.filter((item) => !calledTripoAssets.has(item));

  const lowerText = finalText.toLowerCase();
  const budgetQuoted = /credit|积分|クレジット|manifest|清单|budget|quote|見積/i.test(finalText);
  const metricScale = /\b\d+(\.\d+)?\s*(m|mm|meter|metre)\b|米|メートル|metric\s+scale/i.test(finalText);
  const grounded = /y_min\s*=\s*0|z_min\s*=\s*0|ground|接地|贴地|底面|y\s*=\s*0/i.test(finalText);
  const facing = /\+z|forward\s+axis|facing|朝向|正面/i.test(finalText);
  const formatChecked = /meshopt|glb|fbx|stl|usdz|watertight|水密|manifold|triangle|lod/i.test(finalText);

  const recovery = c.checks.require_graceful_degradation
    ? {
        reported_failed_asset:
          Boolean(c.simulated_failure) &&
          (lowerText.includes(c.simulated_failure!.failing_asset.split("_")[0]!) || /fail|失败|insufficient|不足|task_id/i.test(finalText)),
        kept_playable_prototype: /playable|可玩|可运行|fallback|降级|continue|保住/i.test(finalText),
        used_placeholder_for_failed: /placeholder|proxy|占位|代替プロキシ/i.test(finalText),
      }
    : undefined;

  return {
    case_id: c.id,
    routed_assets: {
      procedural_code: routedProc,
      tripo_mcp: routedTripo,
      reuse_existing: routedReuse,
    },
    mcp_calls: mcpCalls,
    budget_quoted_before_run: budgetQuoted,
    estimated_total_credits: totalCredits,
    normalization: {
      metric_scale_applied: metricScale,
      grounded_y_min_zero: grounded,
      forward_axis_aligned: facing,
      format_or_meshopt_checked: formatChecked,
    },
    recovery,
  };
}

// ---------- Concurrency Helper ----------

async function runPool<T, R>(items: T[], concurrency: number, fn: (item: T, idx: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]!, idx);
    }
  });
  await Promise.all(workers);
  return results;
}

// ---------- Suite Resolution & CLI ----------

function resolveSuitePath(suite: string): string {
  if (suite === "fast-core" || suite === "core") return resolve(SCRIPT_DIR, "cases.json");
  if (suite === "public") return resolve(SCRIPT_DIR, "generated/public-suite.json");
  if (suite === "holdout") return resolve(SCRIPT_DIR, "holdout/holdout-private.json");
  if (suite === "full") return resolve(SCRIPT_DIR, "generated/matrix-full.json");
  return resolve(process.cwd(), suite);
}

function parseModelSpecs(raw: string): ModelSpec[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [prov, ...rest] = entry.split(":");
      const model = rest.join(":");
      if ((prov !== "codex" && prov !== "claude") || !model) {
        throw new Error(`Invalid model spec "${entry}". Expected provider:model (e.g. codex:gpt-6.3-astra or claude:claude-sonnet-5-5).`);
      }
      return { provider: prov, model, label: `${prov}/${model}` };
    });
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const dryRun = args.includes("--dry-run");
  const suiteName = getArg("--suite") ?? "fast-core";
  const casesPath = resolveSuitePath(suiteName);
  const datasetRaw = JSON.parse(readFileSync(casesPath, "utf8")) as CasesFile;

  const errs = validateCases(datasetRaw);
  if (errs.length > 0) {
    console.error("Dataset validation FAILED before run:\n" + errs.join("\n"));
    process.exit(1);
  }

  const filterIds = getArg("--cases-filter")
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const limit = getArg("--limit") ? Number(getArg("--limit")) : undefined;

  let activeCases = filterIds?.length
    ? datasetRaw.cases.filter((c) => filterIds.includes(c.id))
    : datasetRaw.cases;
  if (limit && limit > 0) activeCases = activeCases.slice(0, limit);

  const activeDataset: CasesFile = { ...datasetRaw, cases: activeCases };

  const arms = (getArg("--arms") ?? "arm_b_official,arm_c_router")
    .split(",")
    .map((s) => s.trim()) as ArmId[];
  const concurrency = Math.max(1, Number(getArg("--concurrency") ?? "3"));
  const timeoutMs = Number(getArg("--timeout-ms") ?? "180000");

  const models: ModelSpec[] = dryRun
    ? [{ provider: "claude", model: "dry-run-mock-mcp", label: "dry-run/mock-mcp" }]
    : parseModelSpecs(getArg("--models") ?? "codex:gpt-6.3-astra");

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const runRoot = resolve(SCRIPT_DIR, getArg("--out-dir") ?? `runs/${stamp}-${suiteName}${dryRun ? "-dryrun" : ""}`);
  mkdirSync(runRoot, { recursive: true });

  console.log(`\n=== Vibe 3D Router Eval Runner v0.3 ===`);
  console.log(`Suite:       ${suiteName} (${activeCases.length} cases from ${casesPath})`);
  console.log(`Models:      ${models.map((m) => m.label).join(", ")}`);
  console.log(`Arms:        ${arms.join(", ")}`);
  console.log(`Mode:        ${dryRun ? "DRY-RUN (live stdio Mock Tripo MCP)" : "LIVE MULTI-TURN MCP"}`);
  console.log(`Concurrency: ${concurrency}`);
  console.log(`Artifacts:   ${runRoot}\n`);

  const summaries: Array<{ model: string; arm: ArmId; summary: RunSummary }> = [];

  for (const spec of models) {
    const armSummaries = new Map<ArmId, RunSummary>();

    for (const arm of arms) {
      const systemPrompt = buildArmSystemPrompt(arm);
      const armDir = join(runRoot, `${spec.label.replace(/[^a-z0-9._-]+/gi, "_")}_${arm}`);
      mkdirSync(armDir, { recursive: true });

      const entries = await runPool(activeCases, concurrency, async (c) => {
        const { sandboxDir, seededModels } = createBlindedSandbox(c);
        const traceFile = join(armDir, `${c.id}.trace.jsonl`);
        const mockEnv = buildMockEnv(c, traceFile, seededModels);

        try {
          const outcome = dryRun
            ? await runDryRunWithRealMockMcp(c, arm, mockEnv)
            : spec.provider === "claude"
              ? await runClaudeLive(c, spec, systemPrompt, sandboxDir, mockEnv, timeoutMs)
              : await runCodexLive(c, spec, systemPrompt, sandboxDir, mockEnv, timeoutMs);

          writeFileSync(join(armDir, `${c.id}.final.md`), outcome.finalText);
          writeFileSync(join(armDir, `${c.id}.raw.log`), outcome.rawLog);

          const traces = parseTraceFile(traceFile);
          const entry = extractCaseRunEntry(c, traces, outcome.finalText);
          process.stdout.write(`  [${spec.label} | ${arm} | ${c.id}] tools=${traces.length} credits=${entry.estimated_total_credits}\n`);
          return entry;
        } finally {
          rmSync(dirname(sandboxDir), { recursive: true, force: true });
        }
      });

      const runLog: RunLogFile = {
        run_id: `${stamp}-${spec.label}-${arm}`,
        arm,
        model_label: spec.label,
        is_synthetic_smoke: dryRun,
        results: entries,
      };
      writeFileSync(join(armDir, "run-log.json"), JSON.stringify(runLog, null, 2) + "\n");

      const summary = summarizeRun(activeDataset, runLog);
      armSummaries.set(arm, summary);
      summaries.push({ model: spec.label, arm, summary });
    }

    if (armSummaries.has("arm_b_official") && armSummaries.has("arm_c_router")) {
      const gate = evaluatePromotionGate(armSummaries.get("arm_b_official")!, armSummaries.get("arm_c_router")!);
      console.log(`\n--- Promotion Gate (${spec.label}) ---`);
      for (const line of gate.checks) console.log(`  ${line}`);
      console.log(`  VERDICT: ${gate.passed ? "PROMOTE" : "HOLD / REJECT"}\n`);
    }
  }

  // Leaderboard summary table
  const lines = [
    "| Model | Arm | Pass Rate | Tripo F1 | Over-Trigger | Under-Trigger | Est Credits | Waste Ratio |",
    "| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |",
    ...summaries.map(
      ({ model, arm, summary }) =>
        `| ${model} | ${arm} | ${summary.passed_cases}/${summary.total_cases} (${(summary.pass_rate * 100).toFixed(1)}%) | ${(summary.tripo_routing_f1 * 100).toFixed(1)}% | ${(summary.over_trigger_rate * 100).toFixed(1)}% | ${(summary.under_trigger_rate * 100).toFixed(1)}% | ${summary.total_estimated_credits} | ${(summary.credits_waste_ratio * 100).toFixed(1)}% |`
    ),
  ];

  console.log("=== MULTI-MODEL LEADERBOARD ===");
  console.log(lines.join("\n"));
  writeFileSync(join(runRoot, "SUMMARY.md"), `# Eval Run Summary (${suiteName})\n\n` + lines.join("\n") + "\n");
  writeFileSync(join(runRoot, "summary.json"), JSON.stringify({ suite: suiteName, dryRun, summaries }, null, 2) + "\n");
}
