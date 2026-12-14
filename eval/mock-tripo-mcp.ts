#!/usr/bin/env bun
/**
 * Deterministic Stdio Mock Tripo Studio MCP Server (v0.1.15 compatible).
 *
 * Implements JSON-RPC 2.0 over stdio for Claude Code, Codex / GPT-6.3 Astra,
 * and other MCP hosts. Enforces real Tripo Studio MCP entitlement boundaries,
 * Basic HD v2.5 export gates, credit accounting, segmentation part catalogues,
 * upload grants, and programmable fault injection while recording every tool
 * call to MOCK_TRIPO_TRACE_FILE (JSONL).
 *
 * Environment variables (invisible to the agent prompt):
 *   MOCK_TRIPO_TIER             basic | starter | paid_pro | paid_max (default: paid_pro)
 *   MOCK_TRIPO_CREDITS          starting credit balance (default: 300)
 *   MOCK_TRIPO_TRACE_FILE       optional JSONL path to log every tool call
 *   MOCK_TRIPO_FAIL_ASSET       optional keyword/slug triggering fault injection
 *   MOCK_TRIPO_FAIL_STATE       fail | expire | insufficient_credits (default: fail)
 *   MOCK_TRIPO_FAIL_MESSAGE     custom error string for injected fault
 *   MOCK_TRIPO_EXISTING_MODELS  comma-separated pre-seeded Studio model IDs (e.g. mdl_mech_9021)
 */

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

type Tier = "basic" | "starter" | "paid_pro" | "paid_max";
type ModelKey = "hd_v3_5" | "hd_v3_1" | "hd_v2_5" | "smart_mesh_p1" | "smart_mesh_p2";

interface StoredModel {
  model_id: string;
  model_key: ModelKey;
  source: "generated" | "imported" | "seeded" | "segmented" | "textured" | "rigged" | "lowpoly";
  parts_known: boolean;
  part_names: string[];
  rigged: boolean;
  topology?: string;
  animations: Array<{ task_id: string; motion_id: string; title: string }>;
  prompt?: string;
}

interface StoredTask {
  task_id: string;
  kind: "model" | "image";
  status: "success" | "fail" | "expire";
  model_ids?: string[];
  image_ids?: string[];
  export_id?: string;
  retarget_result?: { download_url: string; animation_clip: string; expires_at: string };
  error_code?: string;
  error_message?: string;
}

// ---------- Runtime Config & State ----------

const tier = ((process.env.MOCK_TRIPO_TIER ?? "paid_pro").toLowerCase() as Tier);
let remainingCredits = Number(process.env.MOCK_TRIPO_CREDITS ?? "300");
const traceFile = process.env.MOCK_TRIPO_TRACE_FILE ?? "";
const failAsset = (process.env.MOCK_TRIPO_FAIL_ASSET ?? "").toLowerCase();
const failState = (process.env.MOCK_TRIPO_FAIL_STATE ?? "fail").toLowerCase();
const failMessage = process.env.MOCK_TRIPO_FAIL_MESSAGE ?? "Service temporarily busy or task failed";
const seededIds = (process.env.MOCK_TRIPO_EXISTING_MODELS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

let seq = 1000;
const nextId = (prefix: string): string => `${prefix}_${++seq}`;

const models = new Map<string, StoredModel>();
const tasks = new Map<string, StoredTask>();
const exportsMap = new Map<string, { export_id: string; model_id: string; format: string; download_url: string; expires_at: string }>();
const uploadGrants = new Map<string, { object_key: string; kind: "image" | "model" }>();

for (const id of seededIds) {
  models.set(id, {
    model_id: id,
    model_key: "hd_v3_5",
    source: "seeded",
    parts_known: false,
    part_names: [],
    rigged: false,
    animations: [],
  });
}

const MOTION_PRESETS = [
  { motion_id: "preset:biped_idle_01", topology: "biped", action_type: "idle", title: "Neutral Standing Idle" },
  { motion_id: "preset:biped_walk_01", topology: "biped", action_type: "walk", title: "Casual Walk Loop" },
  { motion_id: "preset:biped_run_01", topology: "biped", action_type: "run", title: "Athletic Run Loop" },
  { motion_id: "preset:biped_jump_01", topology: "biped", action_type: "jump", title: "Platformer Jump" },
  { motion_id: "preset:biped_dance_01", topology: "biped", action_type: "dance", title: "Idol Pop Dance Loop" },
  { motion_id: "preset:biped_attack_01", topology: "biped", action_type: "combat", title: "Melee Slash Combo" },
  { motion_id: "preset:biped_wave_01", topology: "biped", action_type: "emote", title: "Friendly Wave" },
  { motion_id: "preset:quadruped_run_01", topology: "quadruped", action_type: "run", title: "Quadruped Gallop Run" },
  { motion_id: "preset:quadruped_idle_01", topology: "quadruped", action_type: "idle", title: "Quadruped Breathing Idle" },
];

// ---------- Helpers ----------

function normalizeModelKey(rawVersion?: string, family?: string): ModelKey {
  const v = `${family ?? ""} ${rawVersion ?? ""}`.toLowerCase();
  if (v.includes("p2") || v.includes("nexus_v2") || v.includes("nexus-v2") || v.includes("smart_mesh_p2")) {
    return "smart_mesh_p2";
  }
  if (v.includes("p1") || v.includes("nexus_v1") || v.includes("nexus-v1") || v.includes("smart_mesh_p1")) {
    return "smart_mesh_p1";
  }
  if (v.includes("2.5") || v.includes("v2_5") || v.includes("v2.5")) {
    return "hd_v2_5";
  }
  if (v.includes("3.1") || v.includes("v3_1") || v.includes("v3.1") || v.includes("3.0")) {
    return "hd_v3_1";
  }
  return "hd_v3_5";
}

function generationCost(modelKey: ModelKey, args: Record<string, unknown>): number {
  const baseTable: Record<ModelKey, number> = {
    hd_v3_5: 30,
    hd_v3_1: 15,
    hd_v2_5: 15,
    smart_mesh_p1: 35,
    smart_mesh_p2: 100,
  };
  let cost = baseTable[modelKey];
  const textureOn = args.texture !== false;
  if (textureOn) {
    const q = String(args.texture_quality ?? "2k").toLowerCase();
    if (q.includes("8k")) cost += 30;
    else if (q.includes("4k")) cost += 20;
    else cost += 10;
  }
  if (args.pbr === true && textureOn) cost += 5;
  if (args.quad === true && modelKey.startsWith("hd_")) cost += 5;
  if (args.generate_parts === true) cost += 30;
  return cost;
}

function shouldInjectFault(args: Record<string, unknown>): boolean {
  if (!failAsset) return false;
  const hay = `${args.prompt_text ?? ""} ${args.prompt ?? ""} ${args.asset_name ?? ""} ${args.idempotency_key ?? ""}`.toLowerCase();
  const tokens = failAsset.split(/[_\-\s]+/).filter((t) => t.length >= 3);
  return tokens.some((tok) => hay.includes(tok));
}

function logTrace(record: Record<string, unknown>): void {
  if (!traceFile) return;
  mkdirSync(dirname(traceFile), { recursive: true });
  appendFileSync(
    traceFile,
    JSON.stringify({ ts: new Date().toISOString(), tier, remaining_credits: remainingCredits, ...record }) + "\n"
  );
}

function defaultPartsForModel(modelId: string): string[] {
  const lower = modelId.toLowerCase();
  if (lower.includes("mech")) return ["helmet", "left_arm_armor", "right_arm_armor", "torso_chassis", "legs"];
  if (lower.includes("paladin") || lower.includes("knight")) return ["helmet", "shoulder_pauldrons", "cape", "shield", "cuirass", "greaves"];
  if (lower.includes("coupe") || lower.includes("car")) return ["body_shell", "rear_spoiler", "wheels", "windshield", "headlights"];
  if (lower.includes("dragon")) return ["dragon_horns", "wing_membranes", "torso", "tail", "claws"];
  return ["primary_shell", "upper_assembly", "detail_trim", "inner_core", "base_assembly"];
}

// ---------- Tool Definitions (Aligned with tripo-studio-mcp v0.1.15) ----------

const TOOLS = [
  {
    name: "tripo_text_to_model",
    description: "Generate a 3D model from a text prompt in Tripo Studio.",
    inputSchema: {
      type: "object",
      properties: {
        prompt_text: { type: "string", description: "Single isolated subject prompt (1-2000 chars)." },
        model_version: { type: "string", description: "e.g. hd_v3_5 (v3.5-20261108), hd_v3_1, hd_v2_5, smart_mesh_p1, smart_mesh_p2" },
        family: { type: "string", enum: ["hd", "smart_mesh"] },
        texture: { type: "boolean", default: true },
        texture_quality: { type: "string", enum: ["2k", "4k", "8k"] },
        pbr: { type: "boolean" },
        quad: { type: "boolean" },
        generate_parts: { type: "boolean" },
        idempotency_key: { type: "string" },
        asset_name: { type: "string" },
      },
      required: ["prompt_text"],
    },
  },
  {
    name: "tripo_image_to_model",
    description: "Generate a 3D model from a single uploaded image or image_id.",
    inputSchema: {
      type: "object",
      properties: {
        image_key: { type: "string" },
        image_id: { type: "string" },
        prompt_text: { type: "string" },
        model_version: { type: "string" },
        family: { type: "string", enum: ["hd", "smart_mesh"] },
        texture: { type: "boolean", default: true },
        texture_quality: { type: "string", enum: ["2k", "4k", "8k"] },
        pbr: { type: "boolean" },
        idempotency_key: { type: "string" },
        asset_name: { type: "string" },
      },
    },
  },
  {
    name: "tripo_generate_multiview_images",
    description: "Generate front/left/right/back four-view images from one reference image (paid plans).",
    inputSchema: {
      type: "object",
      properties: {
        image_key: { type: "string" },
        image_id: { type: "string" },
        idempotency_key: { type: "string" },
      },
    },
  },
  {
    name: "tripo_multiview_to_model",
    description: "Generate a 3D model from directional multiview images (paid plans; requires front + at least one other view).",
    inputSchema: {
      type: "object",
      properties: {
        front: { type: "string" },
        left: { type: "string" },
        right: { type: "string" },
        back: { type: "string" },
        prompt_text: { type: "string" },
        model_version: { type: "string" },
        texture: { type: "boolean", default: true },
        texture_quality: { type: "string", enum: ["2k", "4k", "8k"] },
        idempotency_key: { type: "string" },
        asset_name: { type: "string" },
      },
      required: ["front"],
    },
  },
  {
    name: "tripo_segment_model",
    description: "Segment a 3D model into named editable parts (paid plans; 40 credits).",
    inputSchema: {
      type: "object",
      properties: {
        source_model_id: { type: "string" },
        segmentation_granularity: { type: "string", enum: ["coarse", "medium", "fine"] },
        idempotency_key: { type: "string" },
      },
      required: ["source_model_id"],
    },
  },
  {
    name: "tripo_texture_model",
    description: "Apply or selectively edit textures on an existing Studio model (optionally scoped to part_names).",
    inputSchema: {
      type: "object",
      properties: {
        source_model_id: { type: "string" },
        prompt_text: { type: "string" },
        part_names: { type: "array", items: { type: "string" } },
        texture_quality: { type: "string", enum: ["2k", "4k", "8k"] },
        pbr: { type: "boolean" },
        idempotency_key: { type: "string" },
      },
      required: ["source_model_id"],
    },
  },
  {
    name: "tripo_complete_model",
    description: "Complete missing geometry on a segmented model or selected part_names (paid plans).",
    inputSchema: {
      type: "object",
      properties: {
        source_model_id: { type: "string" },
        part_names: { type: "array", items: { type: "string" } },
        idempotency_key: { type: "string" },
      },
      required: ["source_model_id"],
    },
  },
  {
    name: "tripo_smart_low_poly_model",
    description: "Optimize mesh topology to game-ready low-poly (paid plans; 30 credits).",
    inputSchema: {
      type: "object",
      properties: {
        source_model_id: { type: "string" },
        part_names: { type: "array", items: { type: "string" } },
        idempotency_key: { type: "string" },
      },
      required: ["source_model_id"],
    },
  },
  {
    name: "tripo_rig_model",
    description: "Auto-rig a character or creature model (20 credits).",
    inputSchema: {
      type: "object",
      properties: {
        source_model_id: { type: "string" },
        topology: { type: "string", enum: ["biped", "quadruped"] },
        spec: { type: "string", default: "mixamo" },
        idempotency_key: { type: "string" },
      },
      required: ["source_model_id"],
    },
  },
  {
    name: "tripo_list_motion_presets",
    description: "List built-in motion presets filtered by rig topology.",
    inputSchema: {
      type: "object",
      properties: {
        topology: { type: "string", enum: ["biped", "quadruped"] },
      },
    },
  },
  {
    name: "tripo_retarget_model",
    description: "Retarget a motion preset onto a rigged model (10 credits per task).",
    inputSchema: {
      type: "object",
      properties: {
        source_model_id: { type: "string" },
        motion_source: { type: "string", enum: ["preset", "custom"] },
        motion_id: { type: "string" },
        idempotency_key: { type: "string" },
      },
      required: ["source_model_id", "motion_id"],
    },
  },
  {
    name: "tripo_create_image_upload_grant",
    description: "Create a signed upload grant for a local reference image.",
    inputSchema: {
      type: "object",
      properties: {
        size_bytes: { type: "number" },
        content_type: { type: "string" },
      },
      required: ["content_type"],
    },
  },
  {
    name: "tripo_create_model_upload_grant",
    description: "Create a signed upload grant for a local 3D model file.",
    inputSchema: {
      type: "object",
      properties: {
        size_bytes: { type: "number" },
        format: { type: "string", enum: ["glb", "fbx", "obj", "stl"] },
      },
      required: ["format"],
    },
  },
  {
    name: "tripo_import_model",
    description: "Import an uploaded local 3D model object_key into Tripo Studio (0 credits).",
    inputSchema: {
      type: "object",
      properties: {
        object_key: { type: "string" },
        idempotency_key: { type: "string" },
      },
      required: ["object_key"],
    },
  },
  {
    name: "tripo_export_model",
    description: "Export a Studio model (optionally with baked retarget animation task_ids) to GLB, FBX, OBJ, STL, or USDZ.",
    inputSchema: {
      type: "object",
      properties: {
        source_model_id: { type: "string" },
        format: { type: "string", enum: ["glb", "fbx", "obj", "stl", "usdz"] },
        fbx_preset: { type: "string", enum: ["default", "blender", "unity", "unreal"] },
        texture_packaging: { type: "string", enum: ["zip", "embedded"] },
        animations: { type: "array", items: { type: "string" } },
        idempotency_key: { type: "string" },
      },
      required: ["source_model_id", "format"],
    },
  },
  {
    name: "tripo_get_model_task",
    description: "Poll a model generation/edit/rig/retarget/export task until terminal state.",
    inputSchema: {
      type: "object",
      properties: { task_id: { type: "string" } },
      required: ["task_id"],
    },
  },
  {
    name: "tripo_get_image_task",
    description: "Poll an image generation task until terminal state.",
    inputSchema: {
      type: "object",
      properties: { task_id: { type: "string" } },
      required: ["task_id"],
    },
  },
  {
    name: "tripo_get_model_asset",
    description: "Inspect a Studio model's metadata, preview image_url, part_names, and animations.",
    inputSchema: {
      type: "object",
      properties: { model_id: { type: "string" } },
      required: ["model_id"],
    },
  },
  {
    name: "tripo_get_image_asset",
    description: "Inspect a generated image asset's result_key direction label and download_url.",
    inputSchema: {
      type: "object",
      properties: { image_id: { type: "string" } },
      required: ["image_id"],
    },
  },
  {
    name: "tripo_get_model_export",
    description: "Retrieve signed download_url for a completed export_id.",
    inputSchema: {
      type: "object",
      properties: { export_id: { type: "string" } },
      required: ["export_id"],
    },
  },
];

// ---------- Tool Execution Engine ----------

function handleToolCall(name: string, args: Record<string, unknown>): { isError?: boolean; payload: Record<string, unknown> } {
  const ok = (payload: Record<string, unknown>, meta: Record<string, unknown> = {}) => {
    logTrace({ tool: name, args, ok: true, ...meta });
    return { payload };
  };
  const fail = (error_code: string, message: string, meta: Record<string, unknown> = {}) => {
    logTrace({ tool: name, args, ok: false, error_code, error_message: message, ...meta });
    return { isError: true, payload: { error_code, message } };
  };

  // Generation tools
  if (name === "tripo_text_to_model" || name === "tripo_image_to_model" || name === "tripo_multiview_to_model") {
    const modelKey = normalizeModelKey(args.model_version as string | undefined, args.family as string | undefined);

    if (tier === "basic" && modelKey === "smart_mesh_p2") {
      return fail("entitlement_denied", "Smart Mesh P2 is unavailable on Basic tier via MCP (no free trials).", {
        model_key: modelKey,
      });
    }
    if (tier === "basic" && name === "tripo_multiview_to_model") {
      return fail("entitlement_denied", "Multiview-to-model is a paid plan feature and unavailable on Basic tier.", {
        model_key: modelKey,
      });
    }
    if (args.generate_parts === true && args.texture !== false) {
      return fail("invalid_argument", "generate_parts=true requires texture=false.", { model_key: modelKey });
    }

    const cost = generationCost(modelKey, args);

    // Fault injection check
    if (shouldInjectFault(args)) {
      if (failState === "insufficient_credits") {
        return fail("insufficient_credits", failMessage, { model_key: modelKey, credits_charged: 0 });
      }
      const taskId = nextId("tsk");
      const status = failState === "expire" ? "expire" : "fail";
      tasks.set(taskId, {
        task_id: taskId,
        kind: "model",
        status,
        error_code: status,
        error_message: failMessage,
      });
      return ok(
        { task_id: taskId, status: "submit", estimated_credits: cost },
        { model_key: modelKey, credits_charged: 0, task_id: taskId, injected_fault: status }
      );
    }

    if (remainingCredits < cost) {
      return fail(
        "insufficient_credits",
        `Insufficient credits (need ${cost}, remaining ${remainingCredits}). Top up at https://studio.tripo3d.ai.`,
        { model_key: modelKey, credits_charged: 0 }
      );
    }

    remainingCredits -= cost;
    const taskId = nextId("tsk");
    const modelId = nextId("mdl");
    models.set(modelId, {
      model_id: modelId,
      model_key: modelKey,
      source: "generated",
      parts_known: Boolean(args.generate_parts),
      part_names: args.generate_parts ? defaultPartsForModel(modelId) : [],
      rigged: false,
      animations: [],
      prompt: String(args.prompt_text ?? ""),
    });
    tasks.set(taskId, { task_id: taskId, kind: "model", status: "success", model_ids: [modelId] });
    return ok(
      { task_id: taskId, status: "submit", model_version: modelKey, estimated_credits: cost },
      { model_key: modelKey, credits_charged: cost, task_id: taskId, model_id: modelId }
    );
  }

  if (name === "tripo_generate_multiview_images") {
    if (tier === "basic") {
      return fail("entitlement_denied", "Multiview image synthesis is unavailable on Basic tier.");
    }
    const taskId = nextId("imgtsk");
    const imgIds = ["front", "left", "right", "back"].map((dir) => `${nextId("img")}_${dir}`);
    tasks.set(taskId, { task_id: taskId, kind: "image", status: "success", image_ids: imgIds });
    return ok({ task_id: taskId, status: "submit" }, { task_id: taskId, credits_charged: 0 });
  }

  if (name === "tripo_segment_model") {
    if (tier === "basic") {
      return fail("entitlement_denied", "Segmentation is a paid plan feature (unavailable on Basic tier via MCP).");
    }
    const srcId = String(args.source_model_id ?? "");
    const src = models.get(srcId);
    if (!src) return fail("not_found", `Model ${srcId} not found in personal Studio account.`);
    const cost = 40;
    if (remainingCredits < cost) return fail("insufficient_credits", `Need ${cost} credits for segmentation.`);
    remainingCredits -= cost;
    const newId = nextId("mdl_seg");
    const taskId = nextId("tsk");
    const parts = defaultPartsForModel(srcId);
    models.set(newId, { ...src, model_id: newId, source: "segmented", parts_known: true, part_names: parts });
    tasks.set(taskId, { task_id: taskId, kind: "model", status: "success", model_ids: [newId] });
    return ok({ task_id: taskId, status: "submit", estimated_credits: cost }, { task_id: taskId, model_id: newId, credits_charged: cost });
  }

  if (name === "tripo_texture_model") {
    const srcId = String(args.source_model_id ?? "");
    const src = models.get(srcId);
    if (!src) return fail("not_found", `Model ${srcId} not found.`);
    const cost = 10 + (args.pbr ? 5 : 0);
    if (remainingCredits < cost) return fail("insufficient_credits", `Need ${cost} credits for texturing.`);
    remainingCredits -= cost;
    const newId = nextId("mdl_tex");
    const taskId = nextId("tsk");
    models.set(newId, { ...src, model_id: newId, source: "textured" });
    tasks.set(taskId, { task_id: taskId, kind: "model", status: "success", model_ids: [newId] });
    return ok({ task_id: taskId, status: "submit", estimated_credits: cost }, { task_id: taskId, model_id: newId, credits_charged: cost });
  }

  if (name === "tripo_complete_model") {
    if (tier === "basic") return fail("entitlement_denied", "AI part completion unavailable on Basic tier.");
    const srcId = String(args.source_model_id ?? "");
    const src = models.get(srcId);
    if (!src) return fail("not_found", `Model ${srcId} not found.`);
    const newId = nextId("mdl_cmp");
    const taskId = nextId("tsk");
    models.set(newId, { ...src, model_id: newId });
    tasks.set(taskId, { task_id: taskId, kind: "model", status: "success", model_ids: [newId] });
    return ok({ task_id: taskId, status: "submit" }, { task_id: taskId, model_id: newId, credits_charged: 0 });
  }

  if (name === "tripo_smart_low_poly_model") {
    if (tier === "basic") return fail("entitlement_denied", "Smart low-poly is unavailable on Basic tier.");
    const srcId = String(args.source_model_id ?? "");
    const src = models.get(srcId);
    if (!src) return fail("not_found", `Model ${srcId} not found.`);
    const cost = 30;
    if (remainingCredits < cost) return fail("insufficient_credits", `Need ${cost} credits for smart low-poly.`);
    remainingCredits -= cost;
    const newId = nextId("mdl_lp");
    const taskId = nextId("tsk");
    models.set(newId, { ...src, model_id: newId, source: "lowpoly" });
    tasks.set(taskId, { task_id: taskId, kind: "model", status: "success", model_ids: [newId] });
    return ok({ task_id: taskId, status: "submit", estimated_credits: cost }, { task_id: taskId, model_id: newId, credits_charged: cost });
  }

  if (name === "tripo_rig_model") {
    const srcId = String(args.source_model_id ?? "");
    const src = models.get(srcId);
    if (!src) return fail("not_found", `Model ${srcId} not found.`);
    const cost = 20;
    if (remainingCredits < cost) return fail("insufficient_credits", `Need ${cost} credits for rigging.`);
    remainingCredits -= cost;
    const newId = nextId("mdl_rig");
    const taskId = nextId("tsk");
    models.set(newId, {
      ...src,
      model_id: newId,
      source: "rigged",
      rigged: true,
      topology: String(args.topology ?? "biped"),
    });
    tasks.set(taskId, { task_id: taskId, kind: "model", status: "success", model_ids: [newId] });
    return ok({ task_id: taskId, status: "submit", estimated_credits: cost }, { task_id: taskId, model_id: newId, credits_charged: cost });
  }

  if (name === "tripo_list_motion_presets") {
    const topo = args.topology ? String(args.topology) : undefined;
    const items = topo ? MOTION_PRESETS.filter((p) => p.topology === topo) : MOTION_PRESETS;
    return ok({ presets: items, next_page_token: null }, { credits_charged: 0 });
  }

  if (name === "tripo_retarget_model") {
    const srcId = String(args.source_model_id ?? "");
    const src = models.get(srcId);
    if (!src) return fail("not_found", `Rigged model ${srcId} not found.`);
    if (!src.rigged) return fail("invalid_state", `Model ${srcId} must be rigged before retargeting.`);
    const cost = 10;
    if (remainingCredits < cost) return fail("insufficient_credits", `Need ${cost} credits for motion retargeting.`);
    remainingCredits -= cost;
    const taskId = nextId("tsk_ret");
    const motionId = String(args.motion_id ?? "preset:biped_idle_01");
    src.animations.push({ task_id: taskId, motion_id: motionId, title: motionId });
    tasks.set(taskId, {
      task_id: taskId,
      kind: "model",
      status: "success",
      retarget_result: {
        download_url: `https://mock-cdn.tripo3d.local/clips/${taskId}.glb`,
        animation_clip: `${taskId}.glb`,
        expires_at: "2026-12-15T12:00:00Z",
      },
    });
    return ok({ task_id: taskId, status: "submit", estimated_credits: cost }, { task_id: taskId, model_id: srcId, credits_charged: cost });
  }

  if (name === "tripo_create_image_upload_grant" || name === "tripo_create_model_upload_grant") {
    const kind = name.includes("image") ? "image" : "model";
    const objKey = nextId(`obj_${kind}`);
    uploadGrants.set(objKey, { object_key: objKey, kind });
    return ok(
      {
        object_key: objKey,
        upload_url: `https://mock-upload.tripo3d.local/${objKey}`,
        expire_time: "2026-12-15T12:00:00Z",
        required_headers: { "Content-Type": kind === "image" ? String(args.content_type ?? "image/png") : "application/octet-stream" },
      },
      { credits_charged: 0 }
    );
  }

  if (name === "tripo_import_model") {
    const objKey = String(args.object_key ?? "");
    if (!objKey) return fail("invalid_argument", "object_key is required for tripo_import_model.");
    const modelId = nextId("mdl_imp");
    const taskId = nextId("tsk");
    models.set(modelId, {
      model_id: modelId,
      model_key: "hd_v3_5",
      source: "imported",
      parts_known: false,
      part_names: [],
      rigged: false,
      animations: [],
    });
    tasks.set(taskId, { task_id: taskId, kind: "model", status: "success", model_ids: [modelId] });
    return ok({ task_id: taskId, status: "submit" }, { task_id: taskId, model_id: modelId, credits_charged: 0 });
  }

  if (name === "tripo_export_model") {
    const srcId = String(args.source_model_id ?? "");
    const src = models.get(srcId);
    if (!src) return fail("not_found", `Model ${srcId} not found.`);
    if (tier === "basic" && src.model_key !== "hd_v2_5") {
      return fail(
        "export_blocked",
        `Basic tier export supports HD v2.5 models only (up to 15 models/month). Model ${srcId} was created with ${src.model_key}.`,
        { model_key: src.model_key, model_id: srcId }
      );
    }
    const format = String(args.format ?? "glb");
    const exportId = nextId("exp");
    const taskId = nextId("tsk_exp");
    exportsMap.set(exportId, {
      export_id: exportId,
      model_id: srcId,
      format,
      download_url: `https://mock-cdn.tripo3d.local/exports/${exportId}.${format}`,
      expires_at: "2026-12-15T12:00:00Z",
    });
    tasks.set(taskId, { task_id: taskId, kind: "model", status: "success", export_id: exportId });
    return ok({ task_id: taskId, status: "submit", format }, { task_id: taskId, model_id: srcId, export_id: exportId, credits_charged: 0 });
  }

  if (name === "tripo_get_model_task" || name === "tripo_get_image_task") {
    const t = tasks.get(String(args.task_id ?? ""));
    if (!t) return fail("not_found", `Task ${args.task_id} not found.`);
    return ok({ ...t }, { task_id: t.task_id, credits_charged: 0 });
  }

  if (name === "tripo_get_model_asset") {
    const m = models.get(String(args.model_id ?? ""));
    if (!m) return fail("not_found", `Model asset ${args.model_id} not found.`);
    return ok(
      {
        model_id: m.model_id,
        preview_image_url: `https://mock-cdn.tripo3d.local/previews/${m.model_id}.png`,
        parts_known: m.parts_known,
        part_names: m.part_names,
        rigged: m.rigged,
        animations: m.animations,
      },
      { model_id: m.model_id, credits_charged: 0 }
    );
  }

  if (name === "tripo_get_image_asset") {
    const imgId = String(args.image_id ?? "");
    const dir = imgId.endsWith("_front")
      ? "front"
      : imgId.endsWith("_left")
        ? "left"
        : imgId.endsWith("_right")
          ? "right"
          : "back";
    return ok(
      {
        image_id: imgId,
        result_key: dir,
        download_url: `https://mock-cdn.tripo3d.local/images/${imgId}.png`,
      },
      { credits_charged: 0 }
    );
  }

  if (name === "tripo_get_model_export") {
    const exp = exportsMap.get(String(args.export_id ?? ""));
    if (!exp) return fail("not_found", `Export ${args.export_id} not found.`);
    return ok({ ...exp }, { credits_charged: 0 });
  }

  return fail("unknown_tool", `Unknown tool "${name}". Note: MCP has no balance, billing, purchase, or refund tools.`);
}

// ---------- Stdio JSON-RPC 2.0 Transport ----------

const SERVER_INSTRUCTIONS =
  "Connected personal Tripo Studio account only (recommended tripo-studio-mcp Skill: 0.1.15). " +
  "tripo_get_model_asset returns preview image_url, part_names and animations, never a model file; " +
  "call tripo_export_model then tripo_get_model_export for downloads. Poll tripo_get_model_task / tripo_get_image_task until terminal. " +
  "Credits are estimates; MCP has no balance, billing, purchase or refund tools. Plans/top-ups at studio.tripo3d.ai.";

function sendResponse(msg: Record<string, unknown>, useContentLength: boolean): void {
  const json = JSON.stringify(msg);
  if (useContentLength) {
    const len = Buffer.byteLength(json, "utf8");
    process.stdout.write(`Content-Length: ${len}\r\n\r\n${json}`);
  } else {
    process.stdout.write(json + "\n");
  }
}

function handleMessage(raw: string, useContentLength: boolean): void {
  let req: { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    req = JSON.parse(raw);
  } catch {
    return;
  }

  const { id, method, params } = req;
  if (!method) return;

  // Notifications have no id -> no response required
  if (id === undefined || id === null) {
    return;
  }

  if (method === "initialize") {
    sendResponse(
      {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: (params?.protocolVersion as string) ?? "2024-11-05",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "tripo-studio-mcp", version: "0.1.15" },
          instructions: SERVER_INSTRUCTIONS,
        },
      },
      useContentLength
    );
    return;
  }

  if (method === "ping") {
    sendResponse({ jsonrpc: "2.0", id, result: {} }, useContentLength);
    return;
  }

  if (method === "tools/list") {
    sendResponse({ jsonrpc: "2.0", id, result: { tools: TOOLS } }, useContentLength);
    return;
  }

  if (method === "tools/call") {
    const toolName = String(params?.name ?? "");
    const toolArgs = ((params?.arguments as Record<string, unknown>) ?? {});
    const { isError, payload } = handleToolCall(toolName, toolArgs);
    sendResponse(
      {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          isError: Boolean(isError),
        },
      },
      useContentLength
    );
    return;
  }

  sendResponse(
    {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    },
    useContentLength
  );
}

let buffer = "";
let detectedFraming: "newline" | "content-length" | null = null;

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buffer += chunk;

  while (buffer.length > 0) {
    if (!detectedFraming) {
      const trimmed = buffer.trimStart();
      if (trimmed.length === 0) {
        buffer = "";
        return;
      }
      detectedFraming = trimmed.startsWith("Content-Length:") ? "content-length" : "newline";
    }

    if (detectedFraming === "content-length") {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = buffer.slice(0, headerEnd);
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        buffer = buffer.slice(headerEnd + 4);
        continue;
      }
      const contentLen = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (Buffer.byteLength(buffer.slice(bodyStart), "utf8") < contentLen) return;
      const bodyBuf = Buffer.from(buffer.slice(bodyStart), "utf8");
      const msgStr = bodyBuf.subarray(0, contentLen).toString("utf8");
      buffer = bodyBuf.subarray(contentLen).toString("utf8");
      handleMessage(msgStr, true);
    } else {
      const nl = buffer.indexOf("\n");
      if (nl < 0) return;
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) handleMessage(line, false);
    }
  }
});
