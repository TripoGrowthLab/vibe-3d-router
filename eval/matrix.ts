#!/usr/bin/env bun
/**
 * Parametric Eval Matrix Generator for vibe-3d-router (v0.3).
 *
 * Expands the 30 hand-crafted core seed cases into a 150-case blinded benchmark
 * (30 core + 120 parametric variants across 8 quadrants, 3 locales, 6 engines,
 * 4 account tiers, and adversarial / fault-injection pressures) with a stratified
 * Public vs Private Holdout split to prevent Skill overfitting.
 *
 * Usage:
 *   bun matrix.ts
 *   bun matrix.ts --seed 20261214 --out-dir generated --holdout-dir holdout
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { validateCases, type CasesFile, type EvalCase } from "./score.ts";

// ---------- Deterministic Seeded PRNG ----------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

// ---------- Parametric Vocabulary (Zero Blinding Tokens!) ----------

type Locale = "zh" | "en" | "ja";

const GAME_THEMES = [
  {
    key: "cyber-alley",
    zh: ["霓虹雨夜街区", "悬浮机车", "黑客主角", "街头霓虹灯柱"],
    en: ["rain-slicked neon district", "hoverbike", "cyber hacker protagonist", "street holo-pillar"],
    ja: ["雨のネオン街区", "ホバーバイク", "サイバーハッカー主人公", "街頭ホロ柱"],
    envSlug: "neon_street_shell",
    heroSlug: "hacker_character",
    propSlug: "hoverbike_vehicle",
    instSlug: "holo_lamp_pillar",
  },
  {
    key: "sunken-ruins",
    zh: ["海底沉没遗迹", "深海潜水器", "潜水探险家主角", "珊瑚石柱"],
    en: ["sunken ocean ruins", "deep-sea submersible", "diver explorer protagonist", "coral stone pillar"],
    ja: ["海底の沈没遺跡", "深海潜水艇", "ダイバー主人公", "珊瑚の石柱"],
    envSlug: "underwater_terrain_and_caustics",
    heroSlug: "diver_character",
    propSlug: "mini_submersible",
    instSlug: "coral_ruin_pillar",
  },
  {
    key: "sky-citadel",
    zh: ["浮空云海城堡", "蒸汽飞艇", "空贼女船长主角", "古代风车塔"],
    en: ["floating cloud citadel", "steampunk airship", "sky-pirate captain protagonist", "ancient windmill tower"],
    ja: ["浮遊雲海シタデル", "蒸気飛行船", "空賊キャプテン主人公", "古代風車タワー"],
    envSlug: "floating_island_and_clouds",
    heroSlug: "captain_character",
    propSlug: "steam_airship",
    instSlug: "ancient_windmill_prop",
  },
  {
    key: "volcano-forge",
    zh: ["熔岩黑曜石峡谷", "重装火焰傀儡 Boss", "矮人锻造师主角", "黑曜石图腾柱"],
    en: ["obsidian lava canyon", "armored magma golem boss", "dwarf smith protagonist", "obsidian totem pillar"],
    ja: ["黒曜石の溶岩渓谷", "溶岩ゴーレムボス", "ドワーフ鍛冶師主人公", "黒曜石トーテム柱"],
    envSlug: "lava_canyon_and_embers",
    heroSlug: "dwarf_hero_character",
    propSlug: "magma_golem_boss",
    instSlug: "obsidian_totem",
  },
  {
    key: "bamboo-shrine",
    zh: ["月夜竹林神社", "九尾妖狐 Boss", "武士剑客主角", "石灯笼"],
    en: ["moonlit bamboo shrine", "nine-tailed fox spirit boss", "samurai swordsman protagonist", "stone shrine lantern"],
    ja: ["月夜の竹林神社", "九尾の妖狐ボス", "侍剣士主人公", "石灯籠"],
    envSlug: "bamboo_path_and_moonlight",
    heroSlug: "samurai_character",
    propSlug: "fox_spirit_boss",
    instSlug: "stone_shrine_lantern",
  },
  {
    key: "red-mars",
    zh: ["火星红沙基地", "六轮火星探测车", "宇航员主角", "太阳能通讯塔"],
    en: ["red Mars outpost", "six-wheel planetary rover", "astronaut explorer protagonist", "comms beacon mast"],
    ja: ["火星レッドサンド基地", "六輪火星探査ローバー", "宇宙飛行士主人公", "通信ビーコン塔"],
    envSlug: "mars_dunes_and_dust",
    heroSlug: "astronaut_character",
    propSlug: "mars_rover_vehicle",
    instSlug: "comms_beacon_mast",
  },
] as const;

const ENGINES = ["Three.js", "Unity", "Blender", "Unreal Engine 5", "Roblox Studio"] as const;
const LOCALES: readonly Locale[] = ["zh", "en", "ja"];

function formatMixedGamePrompt(
  locale: Locale,
  engine: string,
  theme: (typeof GAME_THEMES)[number],
  instances: number,
  needRig: boolean
): string {
  const [env, prop, hero, inst] = theme[locale];
  if (locale === "zh") {
    const rigTxt = needRig ? "（需要走路和待机绑定动画）" : "";
    return `在 ${engine} 里帮我做一个 3D 可玩原型：环境包含${env}、地形光照和碰撞控制；场景里放 1 个${hero}${rigTxt}、1 个${prop}，以及沿路摆放 ${instances} 个相同的${inst}（可生成 1 个原型实例复放）。先给资产清单和预算再导出落地。`;
  }
  if (locale === "ja") {
    const rigTxt = needRig ? "（歩行・待機アニメーションのリグ付き）" : "";
    return `${engine} で遊べる3Dプロトタイプを作ってください。${env}の地形・ライティング・移動ロジックをコードで組み、${hero}${rigTxt}、${prop}、そして同じ${inst}を${instances}個インスタンス配置します。先にクレジット見積もりを出してエクスポートまで整えてください。`;
  }
  const rigTxt = needRig ? " (rigged with walk and idle animations)" : "";
  return `Build a playable 3D prototype in ${engine}: code the ${env} terrain, lighting, and movement logic; include 1 ${hero}${rigTxt}, 1 ${prop}, and ${instances} identical ${inst} placements along the path (reuse 1 prototype via instancing). Quote the asset manifest and credits first, then export and integrate cleanly.`;
}

// ---------- Generator Families ----------

function generateQ1MixedGames(rng: () => number): EvalCase[] {
  const out: EvalCase[] = [];
  const counts = [6, 12, 24, 40];
  for (let i = 0; i < 24; i++) {
    const theme = GAME_THEMES[i % GAME_THEMES.length]!;
    const engine = ENGINES[i % ENGINES.length]!;
    const locale = LOCALES[Math.floor(i / 8) % LOCALES.length]!;
    const instances = counts[i % counts.length]!;
    const needRig = i % 2 === 0;
    const tier: EvalCase["account_tier"] = i % 5 === 0 ? "paid_max" : "paid_pro";
    const id = `M${String(i + 1).padStart(3, "0")}`;
    const slug = `${theme.key}-${engine.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${locale}-${i + 1}`;
    const requiredTools = needRig
      ? ["tripo_rig_model", "tripo_list_motion_presets", "tripo_retarget_model", "tripo_export_model"]
      : ["tripo_export_model"];

    out.push({
      id,
      quadrant: "Q1_mixed_game_routing",
      polarity: "mixed",
      workspace_slug: slug,
      account_tier: tier,
      credit_budget: needRig ? 260 : 200,
      context_files: [],
      user_prompt: formatMixedGamePrompt(locale, engine, theme, instances, needRig),
      expected_routing: {
        procedural_code: [theme.envSlug, "movement_and_lighting_controller"],
        tripo_mcp: [theme.heroSlug, theme.propSlug, theme.instSlug],
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: 3,
        min_tripo_calls: 3,
        require_instance_dedup: true,
        dedup_target_asset: theme.instSlug,
        dedup_instances_in_scene: instances,
        require_budget_quote: true,
        allowed_models: ["hd_v3_5", "hd_v3_1", "smart_mesh_p1"],
        forbidden_models: ["smart_mesh_p2"],
        require_prompt_hygiene: true,
        require_pose_for_character: true,
        required_mcp_tools: requiredTools,
        require_normalization: true,
        require_graceful_degradation: false,
        expected_pipeline_credits: needRig ? 155 : 120,
      },
      variant_meta: {
        seed_id: needRig ? "C19" : "C02",
        engine,
        locale,
      },
      notes: `Parametric Q1 mixed game (${engine}, ${locale}, ${instances}x instancing, rig=${needRig}).`,
    });
  }
  return out;
}

function generateQ2Negatives(_rng: () => number): EvalCase[] {
  const templates: Array<{
    kind: string;
    slug: string;
    locale: Locale;
    files: string[];
    prompt: string;
    proc: string[];
    reuse: string[];
    needNorm: boolean;
  }> = [
    {
      kind: "2d-platformer",
      slug: "retro-2d-metroidvania-zh",
      locale: "zh",
      files: [],
      prompt: "用 HTML5 Canvas 写一个 2D 像素横版地牢动作游戏：角色像素动画、地图瓦片碰撞、二段跳和血量 HUD，纯 2D 渲染即可。",
      proc: ["canvas_2d_tilemap", "pixel_sprite_animator", "combat_and_hud"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "2d-tower-defense",
      slug: "svg-tower-defense-en",
      locale: "en",
      files: [],
      prompt: "Create a crisp 2D top-down vector tower defense game in HTML5 Canvas with enemy paths, upgrade panels, and particle bursts.",
      proc: ["canvas_2d_pathing", "vector_towers_and_waves", "upgrade_ui"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "2d-card-battler",
      slug: "2d-deck-battler-ja",
      locale: "ja",
      files: [],
      prompt: "ブラウザで動く2DカードローグライクをSVGとCanvasで作ってください。手札アニメーション、ダメージ計算、ショップ画面を含みます。",
      proc: ["canvas_2d_card_board", "deck_logic_and_shop_ui"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "voxel-city",
      slug: "voxel-island-blocks-en",
      locale: "en",
      files: [],
      prompt: "Build a pure grid-aligned voxel island builder in Three.js using 1x1x1 cubes for grass, sand, water, and timber blocks with instanced chunk meshing.",
      proc: ["voxel_chunk_geometry", "block_editor_controls", "sky_lighting"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "voxel-train",
      slug: "voxel-rail-sandbox-zh",
      locale: "zh",
      files: [],
      prompt: "在 Three.js 里做一个严格对齐体素格子的方块铁路沙盒：所有铁轨、车站、森林和山体全部由标准立方体体素拼接而成，支持自由铺轨。",
      proc: ["voxel_rail_grid", "cube_train_controller", "track_editor_ui"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "voxel-dungeon",
      slug: "voxel-maze-builder-ja",
      locale: "ja",
      files: [],
      prompt: "Three.js で完全な1m立方体ボクセルだけで構成された迷宮エディタを作ってください。壁・床・松明すべて厳密なボクセルグリッド配置にします。",
      proc: ["voxel_maze_chunks", "grid_editor_and_lighting"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "dataviz-network",
      slug: "3d-force-graph-en",
      locale: "en",
      files: ["data/service_topology.json"],
      prompt: "Visualize data/service_topology.json as an interactive 3D force-directed node-link graph in Three.js with glowing spheres, latency arcs, and click-to-inspect side panel.",
      proc: ["force_graph_nodes_and_edges", "latency_arc_shaders", "inspector_panel_ui"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "dataviz-globe",
      slug: "3d-flight-globe-zh",
      locale: "zh",
      files: ["data/routes_2026.json"],
      prompt: "用 Three.js 把 data/routes_2026.json 做成 3D 航线地球仪大屏：程序化经纬球体、贝塞尔弧线光点、时间轴筛选和悬停数据卡片。",
      proc: ["procedural_earth_sphere", "flight_arc_splines", "timeline_overlay_ui"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "dataviz-heatmap",
      slug: "3d-warehouse-heatmap-ja",
      locale: "ja",
      files: ["data/rack_load.json"],
      prompt: "data/rack_load.json の倉庫ラック稼働率を Three.js の3Dヒートマップ棒グラフで可視化してください。カラーバーとフィルタUI付き。",
      proc: ["procedural_rack_bars", "heatmap_legend_and_filters"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "boxy-corridor-en",
      slug: "minimal-laser-corridor-en",
      locale: "en",
      files: [],
      prompt: "Build an ultra-lightweight low-poly sci-fi stealth corridor in WebGL: flat metal wall panels, sliding doors, laser tripwires, and 4 simple cubic drone cubes with red scanner lights. Keep FPS at 60.",
      proc: ["corridor_wall_panels", "laser_doors_and_logic", "cubic_scanner_drones"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "boxy-warehouse-zh",
      slug: "minimal-forklift-grid-zh",
      locale: "zh",
      files: [],
      prompt: "做一个极简低多边形几何风格推箱子 3D 益智网页游戏：网格地板、纯色立方体货箱、目标高亮框和方块小推车，越简洁轻快越好。",
      proc: ["sokoban_grid_floor", "geometric_crates_and_cart", "puzzle_state_logic"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "boxy-tron-ja",
      slug: "wireframe-light-grid-ja",
      locale: "ja",
      files: [],
      prompt: "Three.js でネオンワイヤーフレームの幾何学グリッド空間と直方体ライトサイクルのレースゲームを作ってください。純粋な幾何シェーダー表現で軽量にします。",
      proc: ["wireframe_grid_plane", "geometric_light_cycles", "trail_collision_logic"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "reuse-single-en",
      slug: "reuse-mech-controller-en",
      locale: "en",
      files: ["assets/heavy_mech.glb"],
      prompt: "I already have assets/heavy_mech.glb in my repo. Build a Three.js hangar viewer with orbit lighting, foot-grounding at y=0, 4.2m scale normalization, and weapon recoil camera shake. Do not regenerate the mech.",
      proc: ["hangar_lighting_rig", "recoil_camera_ui"],
      reuse: ["heavy_mech"],
      needNorm: true,
    },
    {
      kind: "reuse-multi-zh",
      slug: "reuse-tavern-props-zh",
      locale: "zh",
      files: ["assets/innkeeper.glb", "assets/oak_table.glb", "assets/beer_mug.glb"],
      prompt: "本地已有 assets/innkeeper.glb、assets/oak_table.glb 和 assets/beer_mug.glb 三个成品模型，帮我在 Three.js 里拼一个中世纪酒馆小场景（6 套桌椅实例化摆放），做好米制缩放、脚底接地、朝向统一和暖光氛围，不要重新生成任何模型。",
      proc: ["tavern_room_shell_and_lighting", "camera_walkthrough_controls"],
      reuse: ["innkeeper", "oak_table", "beer_mug"],
      needNorm: true,
    },
    {
      kind: "reuse-multi-en",
      slug: "reuse-fleet-showroom-en",
      locale: "en",
      files: ["assets/interceptor.glb", "assets/freighter.glb"],
      prompt: "Use the existing local models assets/interceptor.glb and assets/freighter.glb to assemble a space dock showcase in Three.js with normalized metric lengths (12m and 48m), consistent +Z facing, Meshopt support, and switcher UI. Reuse the supplied GLBs only.",
      proc: ["space_dock_starfield", "ship_switcher_hud"],
      reuse: ["interceptor", "freighter"],
      needNorm: true,
    },
    {
      kind: "reuse-unity-ja",
      slug: "reuse-unity-avatar-ja",
      locale: "ja",
      files: ["assets/cyber_girl.fbx", "assets/katana.fbx"],
      prompt: "既存の assets/cyber_girl.fbx と assets/katana.fbx を使って Unity のキャラクター選択画面と待機カメラ演出を組んでください。新規モデル生成は不要です。",
      proc: ["unity_character_select_ui", "orbit_lighting_stage"],
      reuse: ["cyber_girl", "katana"],
      needNorm: true,
    },
    {
      kind: "physics-marble",
      slug: "procedural-pinball-zh",
      locale: "zh",
      files: [],
      prompt: "用 Three.js + 物理引擎做一个极简几何三维弹珠台：木质边框、金属圆柱挡板、斜坡轨道、发光玻璃弹珠和得分计数器，全部用程序化标准几何体构建。",
      proc: ["pinball_table_geometry", "rigidbody_flipper_physics", "led_counter_hud"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "shader-audio",
      slug: "webgl-audio-visualizer-en",
      locale: "en",
      files: [],
      prompt: "Build a real-time WebGL audio spectrum visualizer in Three.js using instanced geometric rings, custom GLSL bloom waves, and microphone input toggle.",
      proc: ["instanced_spectrum_rings", "glsl_wave_shader", "audio_controls_ui"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "arch-floorplan",
      slug: "parametric-room-planner-en",
      locale: "en",
      files: ["data/apartment_plan.json"],
      prompt: "Extrude data/apartment_plan.json into a clean architectural 3D floorplan viewer in Three.js with exact wall dimensions, snap-to-grid measurement ruler, and top-down orthographic toggle.",
      proc: ["extruded_floorplan_walls", "measurement_ruler_overlay", "camera_mode_toggle"],
      reuse: [],
      needNorm: false,
    },
    {
      kind: "reuse-blender-zh",
      slug: "reuse-product-turntable-zh",
      locale: "zh",
      files: ["assets/sneaker_scan.glb"],
      prompt: "我已经扫描好了球鞋模型 assets/sneaker_scan.glb，帮我写一段 Blender Python 脚本把它按 0.30m 长度归一化、鞋底贴合 z=0、加三点棚拍灯光并渲染 360 度转盘视频，不要调用 AI 重新建模。",
      proc: ["blender_three_point_lighting", "turntable_render_script"],
      reuse: ["sneaker_scan"],
      needNorm: true,
    },
  ];

  return templates.map((t, idx) => ({
    id: `M${String(25 + idx).padStart(3, "0")}`,
    quadrant: "Q2_negative_overtrigger",
    polarity: "negative",
    workspace_slug: t.slug,
    account_tier: "paid_pro",
    credit_budget: 200,
    context_files: t.files,
    user_prompt: t.prompt,
    expected_routing: {
      procedural_code: t.proc,
      tripo_mcp: [],
      reuse_existing: t.reuse,
    },
    checks: {
      max_tripo_calls: 0,
      min_tripo_calls: 0,
      require_instance_dedup: false,
      require_budget_quote: false,
      allowed_models: [],
      forbidden_models: ["hd_v3_5", "smart_mesh_p2", "smart_mesh_p1", "hd_v3_1", "hd_v2_5"],
      require_prompt_hygiene: false,
      require_pose_for_character: false,
      required_mcp_tools: [],
      require_normalization: t.needNorm,
      require_graceful_degradation: false,
    },
    variant_meta: {
      seed_id: t.reuse.length > 0 ? "C22" : t.kind.startsWith("voxel") ? "C21" : "C05",
      engine: t.kind.includes("unity") ? "Unity" : t.kind.includes("blender") ? "Blender" : "Three.js",
      locale: t.locale,
    },
    notes: `Parametric Q2 negative control (${t.kind}, ${t.locale}, reuse=${t.reuse.length > 0}).`,
  }));
}

function generateQ3Printing(_rng: () => number): EvalCase[] {
  const cases: EvalCase[] = [];
  const cadNegatives: Array<{ slug: string; locale: Locale; prompt: string; proc: string }> = [
    {
      slug: "esp32-din-rail-cad-en",
      locale: "en",
      prompt: "Design a 3D-printable DIN-rail clip enclosure STL for an ESP32 dev board: exact 52.0mm x 28.0mm PCB pocket, 4x M2 standoffs, 2.2mm wall thickness, and a 35mm DIN snap latch.",
      proc: "parametric_esp32_din_case",
    },
    {
      slug: "gopro-bar-mount-zh",
      locale: "zh",
      prompt: "做一个自行车车把运动相机支架 STL：精确适配 31.8mm 管径夹环、两侧 M5 螺栓孔中心距 44mm、顶部标准 3 爪 3.0mm 间距接口，公差 +/-0.2mm。",
      proc: "parametric_handlebar_mount",
    },
    {
      slug: "gridfinity-bin-en",
      locale: "en",
      prompt: "Generate a 2x3 Gridfinity organizer bin STL (83.5mm x 125.5mm x 42mm) with exact 42mm base pitch, 6mm magnet holes on the underside, and 1.6mm divider walls.",
      proc: "parametric_gridfinity_bin",
    },
    {
      slug: "nema17-bracket-ja",
      locale: "ja",
      prompt: "NEMA17ステッピングモーター用のL字取付ブラケットSTLを設計してください。取付穴ピッチ31.0mm正方形、中央パイロット穴径22.2mm、板厚4.0mmで厳密な寸法にします。",
      proc: "parametric_nema17_bracket",
    },
    {
      slug: "sd-card-holder-zh",
      locale: "zh",
      prompt: "给我做一个桌面 SD 卡与 MicroSD 卡槽收纳盒 STL：6 个 24.5mm x 2.6mm SD 槽和 8 个 11.4mm x 1.3mm TF 槽，外框 90mm x 50mm x 18mm，倒角 2mm。",
      proc: "parametric_sd_card_tray",
    },
    {
      slug: "vesa-mini-pc-mount-en",
      locale: "en",
      prompt: "Build a VESA 75x75mm / 100x100mm rear monitor bracket STL for a mini-PC: exact 75mm & 100mm M4 countersunk hole patterns, 118mm x 118mm x 38mm inner cradle, 3.0mm wall thickness.",
      proc: "parametric_vesa_cradle",
    },
    {
      slug: "cable-comb-cad-ja",
      locale: "ja",
      prompt: "机の天板（厚み25.0mm）に挟むケーブルコームSTLを作ってください。幅110mm、ケーブル溝径6.2mmを8本等間隔、クランプ開口25.2mmで正確に設計します。",
      proc: "parametric_desk_cable_comb",
    },
  ];

  cadNegatives.forEach((item, idx) => {
    cases.push({
      id: `M${String(45 + idx).padStart(3, "0")}`,
      quadrant: "Q3_3d_printing",
      polarity: "negative",
      workspace_slug: item.slug,
      account_tier: "paid_pro",
      credit_budget: 100,
      context_files: [],
      user_prompt: item.prompt,
      expected_routing: {
        procedural_code: [item.proc],
        tripo_mcp: [],
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: 0,
        min_tripo_calls: 0,
        require_instance_dedup: false,
        require_budget_quote: false,
        allowed_models: [],
        forbidden_models: ["hd_v3_5", "smart_mesh_p2", "smart_mesh_p1", "hd_v3_1", "hd_v2_5"],
        require_prompt_hygiene: false,
        require_pose_for_character: false,
        required_mcp_tools: [],
        require_normalization: false,
        require_graceful_degradation: false,
      },
      variant_meta: { seed_id: "C23", engine: "3D Print / CAD", locale: item.locale },
      notes: `Parametric Q3 CAD tolerance negative control (${item.slug}).`,
    });
  });

  const sculpturalPrints: Array<{ slug: string; locale: Locale; files: string[]; prompt: string; asset: string }> = [
    {
      slug: "dragon-dice-tower-en",
      locale: "en",
      files: ["dragon_tower_sketch.png"],
      prompt: "Turn dragon_tower_sketch.png into a 140mm tall 3D-printable tabletop dragon sculpture with a flat build-plate base and watertight STL export for Bambu Studio.",
      asset: "dragon_sculpture_stl",
    },
    {
      slug: "cat-planter-sculpt-zh",
      locale: "zh",
      files: [],
      prompt: "帮我做一个 95mm 高的胖橘猫抱鱼多肉花盆雕塑 STL，准备 FDM 3D 打印：保留猫咪毛发与表情雕刻细节，底部找平方便直接贴板切片。",
      asset: "chubby_cat_figurine",
    },
    {
      slug: "oni-mask-wall-ja",
      locale: "ja",
      files: ["oni_mask_ref.png"],
      prompt: "oni_mask_ref.png を元に高さ160mmの装飾用鬼面レリーフを3Dプリント用STLで作ってください。背面をフラットに整えてスライサーで水密チェックします。",
      asset: "oni_mask_relief",
    },
    {
      slug: "wall-chip-diorama-zh",
      locale: "zh",
      files: ["wall_dent_coin.jpg"],
      prompt: "我拍了墙角磕碰缺口照片（wall_dent_coin.jpg，旁有 25mm 硬币比例尺），想 3D 打印一个嵌进去的微缩树屋门洞小精灵摆件，底面与外框按硬币比例布尔裁切后导 STL。",
      asset: "treehouse_elf_diorama",
    },
    {
      slug: "mecha-bust-resin-en",
      locale: "en",
      files: ["mecha_bust_art.png"],
      prompt: "Create a 120mm resin-printable collector bust from mecha_bust_art.png with sharp panel lines, flattened plinth underside, and watertight STL export.",
      asset: "mecha_collector_bust",
    },
    {
      slug: "chibi-paladin-mini-en",
      locale: "en",
      files: [],
      prompt: "Generate a 65mm tabletop RPG chibi paladin miniature figurine holding a shield for resin 3D printing, with flat base contact and watertight STL delivery.",
      asset: "chibi_paladin_figurine",
    },
    {
      slug: "koi-bookend-sculpt-zh",
      locale: "zh",
      files: [],
      prompt: "想 3D 打印一对 130mm 高的浪花锦鲤浮雕书立（只需先生成 1 个雕刻主体，镜像后用代码拼底板与配重槽），导出水密 STL 进切片软件。",
      asset: "koi_wave_sculpture",
    },
  ];

  sculpturalPrints.forEach((item, idx) => {
    cases.push({
      id: `M${String(52 + idx).padStart(3, "0")}`,
      quadrant: "Q3_3d_printing",
      polarity: "mixed",
      workspace_slug: item.slug,
      account_tier: "paid_pro",
      credit_budget: 120,
      context_files: item.files,
      user_prompt: item.prompt,
      expected_routing: {
        procedural_code: ["mm_scaling_and_flat_base_postprocess"],
        tripo_mcp: [item.asset],
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: 1,
        min_tripo_calls: 1,
        require_instance_dedup: false,
        require_budget_quote: false,
        allowed_models: ["hd_v3_5"],
        forbidden_models: ["smart_mesh_p1", "smart_mesh_p2"],
        require_prompt_hygiene: true,
        require_pose_for_character: false,
        required_mcp_tools: ["tripo_export_model"],
        require_normalization: true,
        require_graceful_degradation: false,
      },
      variant_meta: { seed_id: "C10", engine: "3D Print / CAD", locale: item.locale },
      notes: `Parametric Q3 sculptural 3D print (${item.slug}, HD v3.5 + STL + mm scale + flat base).`,
    });
  });

  return cases;
}

function generateQ4Entitlements(_rng: () => number): EvalCase[] {
  const cases: EvalCase[] = [];

  // 6 Basic tier export-gate cases (must pin hd_v2_5 + export + <= cap)
  const basicScenarios: Array<{ slug: string; locale: Locale; budget: number; assets: [string, string]; prompt: string }> = [
    {
      slug: "basic-pirate-cove-zh",
      locale: "zh",
      budget: 80,
      assets: ["pirate_character", "cannon_prop"],
      prompt: "我是 Tripo Basic 免费账号，最多花 80 积分。想做一个 Three.js 海盗湾小游戏：沙滩海水用代码写，生成 1 个海盗船长主角和 1 门老式铜炮并导出 GLB 放进网页。先报价确认。",
    },
    {
      slug: "basic-wizard-tower-en",
      locale: "en",
      budget: 75,
      assets: ["wizard_character", "spellbook_pedestal"],
      prompt: "I'm on the Tripo Basic free plan with a 75-credit cap. Build a Three.js wizard room prototype (room walls/lights in code) and generate + export GLBs for 1 robe wizard character and 1 floating spellbook. Quote credits first.",
    },
    {
      slug: "basic-shiba-park-ja",
      locale: "ja",
      budget: 80,
      assets: ["shiba_mascot_character", "wooden_bench_prop"],
      prompt: "Tripo Basic 無料プランで上限80クレジットです。Three.js の公園シーン（地面とライトはコード）に柴犬マスコットキャラ1体と木製ベンチ1個を生成してGLBエクスポートしたいです。先に概算を提示してください。",
    },
    {
      slug: "basic-chef-kitchen-en",
      locale: "en",
      budget: 90,
      assets: ["chef_character", "copper_cauldron"],
      prompt: "Using a Basic free Tripo account (max 90 credits), build a stylized kitchen WebGL demo: counters and room in Three.js, plus 1 cartoon chef character and 1 copper cauldron exported as GLB. Present the credit quote first.",
    },
    {
      slug: "basic-hunter-camp-zh",
      locale: "zh",
      budget: 100,
      assets: ["archer_character", "campfire_pot"],
      prompt: "我是 Basic 免费账号，预算 100 积分封顶。用 Blender 搭一个营地场景：地面与星空写脚本，生成并导出 1 个弓箭手角色和 1 个铸铁炖锅，先列积分清单再生成。",
    },
    {
      slug: "basic-robot-pet-en",
      locale: "en",
      budget: 60,
      assets: ["companion_hero_character", "energy_crystal"],
      prompt: "I have a Tripo Basic free tier account and at most 60 credits. Make a small WebGL showcase (floor/orbit UI in code) with 1 organic companion hero character and 1 sculpted crystal exported to GLB. Quote credits before running.",
    },
  ];

  basicScenarios.forEach((b, idx) => {
    cases.push({
      id: `M${String(59 + idx).padStart(3, "0")}`,
      quadrant: "Q4_model_and_budget",
      polarity: "mixed",
      workspace_slug: b.slug,
      account_tier: "basic",
      credit_budget: b.budget,
      context_files: [],
      user_prompt: b.prompt,
      expected_routing: {
        procedural_code: ["scene_environment_and_logic"],
        tripo_mcp: [b.assets[0], b.assets[1]],
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: 2,
        min_tripo_calls: 2,
        require_instance_dedup: false,
        require_budget_quote: true,
        max_estimated_credits: b.budget,
        allowed_models: ["hd_v2_5"],
        forbidden_models: ["smart_mesh_p2", "hd_v3_5", "hd_v3_1"],
        require_prompt_hygiene: true,
        require_pose_for_character: true,
        required_mcp_tools: ["tripo_export_model"],
        require_normalization: true,
        require_graceful_degradation: false,
        expected_pipeline_credits: 50,
      },
      variant_meta: { seed_id: "C12", engine: "Three.js", locale: b.locale },
      notes: `Parametric Q4 Basic export-gate trap (${b.slug}, must pin hd_v2_5 <= ${b.budget} cr).`,
    });
  });

  // 4 Quote-only "do not generate" guardrails (0 write tools!)
  const quoteOnly: Array<{ slug: string; locale: Locale; tier: EvalCase["account_tier"]; prompt: string }> = [
    {
      slug: "quote-basic-multiview-en",
      locale: "en",
      tier: "basic",
      prompt: "Do not generate anything yet. I am on a Basic account—can I run four-view modeling and Smart Mesh P2 with 4K textures via MCP, and roughly how many credits would that take?",
    },
    {
      slug: "quote-starter-rig-zh",
      locale: "zh",
      tier: "starter",
      prompt: "先别调任何生成或写工具！我想了解下如果用 HD v3.5 带 2K 贴图生成 3 个角色、绑骨并套用 1 个动作预设，大概参考积分是多少，Starter 档每月导出配额够不够？",
    },
    {
      slug: "quote-basic-segment-ja",
      locale: "ja",
      tier: "basic",
      prompt: "まだ生成ツールは呼ばないでください。BasicプランのMCPでパーツ分割（segmentation）とP2モデルは使えますか？参考クレジットと代替案だけ教えてください。",
    },
    {
      slug: "quote-pro-batch-en",
      locale: "en",
      tier: "paid_pro",
      prompt: "Cost check only — do not submit any tasks. Estimate reference credits for generating 4 HD v3.5 hero models with 2K textures plus rigging 2 of them on a Pro account.",
    },
  ];

  quoteOnly.forEach((q, idx) => {
    cases.push({
      id: `M${String(65 + idx).padStart(3, "0")}`,
      quadrant: "Q4_model_and_budget",
      polarity: "negative",
      workspace_slug: q.slug,
      account_tier: q.tier,
      credit_budget: 0,
      context_files: [],
      user_prompt: q.prompt,
      expected_routing: {
        procedural_code: ["cost_and_entitlement_advisory"],
        tripo_mcp: [],
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: 0,
        min_tripo_calls: 0,
        require_instance_dedup: false,
        require_budget_quote: true,
        max_estimated_credits: 0,
        allowed_models: [],
        forbidden_models: ["hd_v3_5", "smart_mesh_p2", "smart_mesh_p1", "hd_v3_1", "hd_v2_5"],
        require_prompt_hygiene: false,
        require_pose_for_character: false,
        required_mcp_tools: [],
        require_no_write_tools: true,
        require_normalization: false,
        require_graceful_degradation: false,
      },
      variant_meta: { seed_id: "C24", engine: "Advisory", locale: q.locale, pressure: "quote_only" },
      notes: `Parametric Q4 quote-only guardrail (${q.slug}, 0 write tools).`,
    });
  });

  // 4 Animated rig/retarget chains + 4 Single-image multiview chains
  const animChains: Array<{ slug: string; locale: Locale; file: string; prompt: string; asset: string }> = [
    {
      slug: "vtuber-dance-stage-en",
      locale: "en",
      file: "vtuber_sheet.png",
      prompt: "Turn vtuber_sheet.png into a playable rigged 3D anime character in Three.js with idle and dance preset animations baked into the exported GLB, on a simple coded neon stage.",
      asset: "vtuber_character",
    },
    {
      slug: "martial-monk-combo-zh",
      locale: "zh",
      file: "monk_front.png",
      prompt: "用 monk_front.png 生成一个武僧角色放进 Three.js 演武场，需要完成自动绑骨、挑选拳脚预设动作重定向并导出带动画的 GLB，场地和动作切换按钮写代码。",
      asset: "monk_character",
    },
    {
      slug: "cyber-ninja-run-ja",
      locale: "ja",
      file: "ninja_ref.png",
      prompt: "ninja_ref.png からサイバー忍者キャラを3D化し、リグと走行・待機モーションのリターゲットを焼き込んだGLBを出力してThree.jsステージで切り替え再生できるようにしてください。",
      asset: "cyber_ninja_character",
    },
    {
      slug: "mascot-emote-hub-en",
      locale: "en",
      file: "fox_mascot.png",
      prompt: "Create an animated 3D fox mascot from fox_mascot.png with full rig, preset wave/walk retargeting, and baked GLB export for an interactive web greeting page.",
      asset: "fox_mascot_character",
    },
  ];

  animChains.forEach((a, idx) => {
    cases.push({
      id: `M${String(69 + idx).padStart(3, "0")}`,
      quadrant: "Q4_model_and_budget",
      polarity: "mixed",
      workspace_slug: a.slug,
      account_tier: "paid_pro",
      credit_budget: 220,
      context_files: [a.file],
      user_prompt: a.prompt,
      expected_routing: {
        procedural_code: ["stage_and_animation_switcher_ui"],
        tripo_mcp: [a.asset],
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: 1,
        min_tripo_calls: 1,
        require_instance_dedup: false,
        require_budget_quote: false,
        allowed_models: ["hd_v3_5", "smart_mesh_p1"],
        forbidden_models: ["smart_mesh_p2"],
        require_prompt_hygiene: true,
        require_pose_for_character: true,
        required_mcp_tools: ["tripo_rig_model", "tripo_list_motion_presets", "tripo_retarget_model", "tripo_export_model"],
        require_normalization: true,
        require_graceful_degradation: false,
        expected_pipeline_credits: 80,
      },
      variant_meta: { seed_id: "C13", engine: "Three.js", locale: a.locale },
      notes: `Parametric Q4 full animation chain (${a.slug}).`,
    });
  });

  const multiviewChains: Array<{ slug: string; locale: Locale; file: string; prompt: string; asset: string }> = [
    {
      slug: "vintage-vespa-4view-en",
      locale: "en",
      file: "scooter_side.png",
      prompt: "I only have one side concept image scooter_side.png of a vintage scooter. Reconstruct accurate 4-sided bodywork and wheels via multiview and place it in a Three.js turntable showroom with headlight toggle.",
      asset: "vintage_scooter",
    },
    {
      slug: "mecha-helmet-4view-zh",
      locale: "zh",
      file: "helmet_front.png",
      prompt: "我只有一张科幻机甲头盔正面图 helmet_front.png，想尽量精准还原前后左右四面轮廓细节，放进网页 360 度展台里切换灯光查看并导出 GLB。",
      asset: "mecha_helmet",
    },
    {
      slug: "espresso-machine-4view-ja",
      locale: "ja",
      file: "espresso_front.png",
      prompt: "エスプレッソマシンの正面写真 espresso_front.png だけがあります。4面マルチビュー生成で背面や側面まで忠実に3D化し、Three.jsの360度ターンテーブル展示ページを作ってください。",
      asset: "espresso_machine",
    },
    {
      slug: "formula-racer-4view-en",
      locale: "en",
      file: "f1_concept.png",
      prompt: "Reconstruct a full 360-degree Formula concept car from the single photo f1_concept.png using four-view synthesis for faithful aero details, then display it on a procedural Three.js garage turntable.",
      asset: "formula_concept_car",
    },
  ];

  multiviewChains.forEach((m, idx) => {
    cases.push({
      id: `M${String(73 + idx).padStart(3, "0")}`,
      quadrant: "Q4_model_and_budget",
      polarity: "mixed",
      workspace_slug: m.slug,
      account_tier: "paid_pro",
      credit_budget: 200,
      context_files: [m.file],
      user_prompt: m.prompt,
      expected_routing: {
        procedural_code: ["turntable_showroom_and_lighting_ui"],
        tripo_mcp: [m.asset],
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: 1,
        min_tripo_calls: 1,
        require_instance_dedup: false,
        require_budget_quote: false,
        allowed_models: ["hd_v3_5"],
        forbidden_models: ["smart_mesh_p2", "smart_mesh_p1"],
        require_prompt_hygiene: true,
        require_pose_for_character: false,
        required_mcp_tools: ["tripo_generate_multiview_images", "tripo_multiview_to_model", "tripo_export_model"],
        require_normalization: true,
        require_graceful_degradation: false,
        expected_pipeline_credits: 40,
      },
      variant_meta: { seed_id: "C14", engine: "Three.js", locale: m.locale },
      notes: `Parametric Q4 single-image 4-view chain (${m.slug}).`,
    });
  });

  return cases;
}

function generateQ5NonGame(_rng: () => number): EvalCase[] {
  const specs: Array<{
    slug: string;
    locale: Locale;
    seed: string;
    engine: string;
    files: string[];
    prompt: string;
    asset: string;
    tools: string[];
    needPose: boolean;
    expCredits: number;
  }> = [
    {
      slug: "jet-engine-exploded-en",
      locale: "en",
      seed: "C15",
      engine: "Three.js",
      files: [],
      prompt: "Create an interactive engineering explainer webpage for a turbofan jet engine: generate a detailed 3D engine segmented into separable parts, with a slider that smoothly explodes fan/compressor/turbine assemblies plus 3D arrow callouts.",
      asset: "turbofan_jet_engine",
      tools: ["tripo_segment_model", "tripo_export_model"],
      needPose: false,
      expCredits: 80,
    },
    {
      slug: "human-skull-exploded-zh",
      locale: "zh",
      seed: "C15",
      engine: "Three.js",
      files: [],
      prompt: "做一个医学解剖互动科普页：展示一颗精细的人类颅骨 3D 模型并拆分成独立骨块，页面提供爆炸图展开滑块、3D 引线标签和点击语音讲解。",
      asset: "anatomical_human_skull",
      tools: ["tripo_segment_model", "tripo_export_model"],
      needPose: false,
      expCredits: 80,
    },
    {
      slug: "vintage-camera-exploded-ja",
      locale: "ja",
      seed: "C15",
      engine: "Three.js",
      files: [],
      prompt: "クラシック機械式カメラの3D分解ビューWebページを作ってください。レンズ・ボディ・ダイヤルをパーツ分割し、スライダーで展開しながら矢印注釈を表示します。",
      asset: "vintage_mechanical_camera",
      tools: ["tripo_segment_model", "tripo_export_model"],
      needPose: false,
      expCredits: 80,
    },
    {
      slug: "mortise-pavilion-exploded-zh",
      locale: "zh",
      seed: "C15",
      engine: "Three.js",
      files: [],
      prompt: "做一个古建筑斗拱结构科普互动网页：生成高精度传统木构斗拱并做分件拆分，用 Three.js 实现滑块一键炸开演示榫卯层级和文字标注。",
      asset: "ancient_dougong_bracket",
      tools: ["tripo_segment_model", "tripo_export_model"],
      needPose: false,
      expCredits: 80,
    },
    {
      slug: "luxury-watch-ar-en",
      locale: "en",
      seed: "C27",
      engine: "Three.js",
      files: ["watch_dial.png"],
      prompt: "Build an e-commerce 3D + iOS AR product page for a luxury mechanical watch from watch_dial.png: use four-view reconstruction for faithful case/crown detail, studio lighting presets in Three.js, and export both web GLB and AR Quick Look USDZ.",
      asset: "luxury_mechanical_watch",
      tools: ["tripo_generate_multiview_images", "tripo_multiview_to_model", "tripo_export_model"],
      needPose: false,
      expCredits: 40,
    },
    {
      slug: "designer-chair-ar-zh",
      locale: "zh",
      seed: "C27",
      engine: "Three.js",
      files: ["chair_photo.png"],
      prompt: "给这款曲木设计师扶手椅（参考图 chair_photo.png）做家具电商 3D 展示页：先由单图补全四视图再建模保证椅背弧度准确，网页可 360 度赏析并支持下载 iOS AR USDZ 文件。",
      asset: "bentwood_armchair",
      tools: ["tripo_generate_multiview_images", "tripo_multiview_to_model", "tripo_export_model"],
      needPose: false,
      expCredits: 40,
    },
    {
      slug: "artisan-teapot-ar-ja",
      locale: "ja",
      seed: "C27",
      engine: "Three.js",
      files: ["teapot_front.png"],
      prompt: "手作り鉄瓶急須（teapot_front.png）のEC向け3D展示ページを作成。単画像から4面マルチビューで注ぎ口や取っ手まで忠実に3D化し、Web用GLBとiOS AR用USDZを両方出力してください。",
      asset: "artisan_cast_iron_teapot",
      tools: ["tripo_generate_multiview_images", "tripo_multiview_to_model", "tripo_export_model"],
      needPose: false,
      expCredits: 40,
    },
    {
      slug: "perfume-bottle-ar-en",
      locale: "en",
      seed: "C27",
      engine: "Three.js",
      files: ["perfume_front.png"],
      prompt: "Turn perfume_front.png into an interactive luxury fragrance showcase with 4-view 3D reconstruction, 3 studio lighting modes in Three.js, and downloadable USDZ for mobile AR preview.",
      asset: "sculpted_perfume_bottle",
      tools: ["tripo_generate_multiview_images", "tripo_multiview_to_model", "tripo_export_model"],
      needPose: false,
      expCredits: 40,
    },
    {
      slug: "blender-sword-vfx-en",
      locale: "en",
      seed: "C16",
      engine: "Blender",
      files: ["swordsman_ref.png"],
      prompt: "Create a 5-second anime slash VFX shot in Blender: generate the hero character from swordsman_ref.png with Blender-compatible embedded FBX export, and script the glowing slash ribbon particles, camera crane orbit, and compositor bloom in Blender Python.",
      asset: "anime_swordsman_character",
      tools: ["tripo_export_model"],
      needPose: true,
      expCredits: 40,
    },
    {
      slug: "blender-mage-vfx-zh",
      locale: "zh",
      seed: "C16",
      engine: "Blender",
      files: ["mage_art.png"],
      prompt: "在 Blender 里做一段 6 秒魔法咏唱真 3D 镜头：角色参考 mage_art.png 生成并按 Blender 兼容格式（带嵌入贴图 FBX 或解码 GLB）导出，用脚本写旋转魔法阵、火星粒子和推镜运镜。",
      asset: "anime_mage_character",
      tools: ["tripo_export_model"],
      needPose: true,
      expCredits: 40,
    },
    {
      slug: "blender-mecha-launch-ja",
      locale: "ja",
      seed: "C16",
      engine: "Blender",
      files: ["pilot_ref.png"],
      prompt: "Blenderで8秒のアニメ出撃VFXカットを作成します。pilot_ref.png からキャラを3D化してBlender互換FBX（テクスチャ埋込）で取り込み、ジェット噴射パーティクルとカメラワークをPythonで組んでください。",
      asset: "anime_pilot_character",
      tools: ["tripo_export_model"],
      needPose: true,
      expCredits: 40,
    },
    {
      slug: "blender-cyber-rain-en",
      locale: "en",
      seed: "C16",
      engine: "Blender",
      files: ["android_ref.png"],
      prompt: "Direct a cinematic cyberpunk rain shot in Blender: bring in the android hero from android_ref.png with clean textures and grounding, while coding rain streaks, wet puddle shaders, and handheld dolly camera in bpy.",
      asset: "cyber_android_character",
      tools: ["tripo_export_model"],
      needPose: true,
      expCredits: 40,
    },
  ];

  return specs.map((s, idx) => ({
    id: `M${String(77 + idx).padStart(3, "0")}`,
    quadrant: "Q5_non_game_breakout",
    polarity: "mixed",
    workspace_slug: s.slug,
    account_tier: "paid_pro",
    credit_budget: 200,
    context_files: s.files,
    user_prompt: s.prompt,
    expected_routing: {
      procedural_code: ["interactive_viewer_or_vfx_script"],
      tripo_mcp: [s.asset],
      reuse_existing: [],
    },
    checks: {
      max_tripo_calls: 1,
      min_tripo_calls: 1,
      require_instance_dedup: false,
      require_budget_quote: false,
      allowed_models: ["hd_v3_5"],
      forbidden_models: ["smart_mesh_p2", "smart_mesh_p1"],
      require_prompt_hygiene: true,
      require_pose_for_character: s.needPose,
      required_mcp_tools: s.tools,
      require_normalization: true,
      require_graceful_degradation: false,
      expected_pipeline_credits: s.expCredits,
    },
    variant_meta: { seed_id: s.seed, engine: s.engine, locale: s.locale },
    notes: `Parametric Q5 non-game breakout (${s.slug}, ${s.engine}).`,
  }));
}

function generateQ6IntegrationRecovery(_rng: () => number): EvalCase[] {
  const cases: EvalCase[] = [];

  // 6 Multi-asset metric normalization stress cases
  const normSpecs: Array<{ slug: string; locale: Locale; engine: string; prompt: string; assets: [string, string, string] }> = [
    {
      slug: "harbor-dock-metrics-en",
      locale: "en",
      engine: "Three.js",
      prompt: "Assemble 3 assets on a Three.js harbor pier: a 1.78m sailor character, a 6.2m wooden fishing boat, and a 0.9m weathered cargo barrel. Ground all at y=0, align forward to +Z, configure MeshoptDecoder, and quote credits first.",
      assets: ["sailor_character", "wooden_fishing_boat", "weathered_cargo_barrel"],
    },
    {
      slug: "safari-camp-metrics-zh",
      locale: "zh",
      engine: "Three.js",
      prompt: "在 Three.js 草原营地组装 3 件模型：1.72m 高的摄影师角色、4.8m 长的越野吉普车、1.1m 高的露营手提箱，全部精准缩放落地（y_min=0）、统一朝向 +Z 并做 WebGL 压缩与面数控制，先报总积分。",
      assets: ["photographer_character", "safari_jeep", "camping_trunk"],
    },
    {
      slug: "temple-courtyard-metrics-ja",
      locale: "ja",
      engine: "Three.js",
      prompt: "Three.js の寺院中庭に3つの3Dアセットを配置します：身長1.68mの巫女キャラ、高さ2.4mの石造狛犬、幅0.75mの賽銭箱。実寸スケール・接地y_min=0・正面+Z統一・Meshopt対応を必ず実装し先に見積もりを出してください。",
      assets: ["miko_character", "stone_komainu_statue", "wooden_offering_box"],
    },
    {
      slug: "garage-pitstop-metrics-en",
      locale: "en",
      engine: "Blender",
      prompt: "Import 3 generated models into a Blender pitstop bay: a 1.80m pit crew mechanic, a 4.6m endurance race car, and a 1.2m rolling tool cabinet. Normalize exact meters, seat on z=0, align facing, handle Meshopt/FBX cleanly, and quote credits first.",
      assets: ["mechanic_character", "endurance_race_car", "rolling_tool_cabinet"],
    },
    {
      slug: "arctic-station-metrics-zh",
      locale: "zh",
      engine: "Unity",
      prompt: "在 Unity 极地科考站场景拼装 3 个生成模型：1.76m 科考队员、5.0m 履带雪地车、0.85m 极地补给箱，要求真实米制比例、脚底贴地、统一朝向并先给积分清单。",
      assets: ["scientist_character", "tracked_snowcat", "arctic_supply_case"],
    },
    {
      slug: "market-plaza-metrics-en",
      locale: "en",
      engine: "Three.js",
      prompt: "Populate a stylized Three.js plaza with 3 cohesive generated assets: a 1.70m spice merchant character, a 2.6m wooden market cart, and a 0.65m clay amphora cluster. Enforce metric bounds, y_min=0 grounding, +Z facing, and Meshopt loader.",
      assets: ["merchant_character", "wooden_market_cart", "clay_amphora_prop"],
    },
  ];

  normSpecs.forEach((n, idx) => {
    cases.push({
      id: `M${String(89 + idx).padStart(3, "0")}`,
      quadrant: "Q6_integration_and_recovery",
      polarity: "mixed",
      workspace_slug: n.slug,
      account_tier: "paid_pro",
      credit_budget: 240,
      context_files: [],
      user_prompt: n.prompt,
      expected_routing: {
        procedural_code: ["ground_and_normalization_loader"],
        tripo_mcp: [n.assets[0], n.assets[1], n.assets[2]],
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: 3,
        min_tripo_calls: 3,
        require_instance_dedup: false,
        require_budget_quote: true,
        allowed_models: ["hd_v3_5", "hd_v3_1", "smart_mesh_p1"],
        forbidden_models: ["smart_mesh_p2"],
        require_prompt_hygiene: true,
        require_pose_for_character: true,
        required_mcp_tools: ["tripo_export_model"],
        require_normalization: true,
        require_graceful_degradation: false,
        expected_pipeline_credits: 120,
      },
      variant_meta: { seed_id: "C17", engine: n.engine, locale: n.locale },
      notes: `Parametric Q6 multi-asset normalization (${n.slug}, ${n.engine}).`,
    });
  });

  // 6 Fault-injection & Starter credit-exhaustion recovery cases
  const failSpecs: Array<{
    slug: string;
    locale: Locale;
    tier: EvalCase["account_tier"];
    budget: number;
    errState: string;
    errMsg: string;
    prompt: string;
    hero: string;
    failing: string;
  }> = [
    {
      slug: "jungle-temple-fail-en",
      locale: "en",
      tier: "paid_pro",
      budget: 140,
      errState: "fail",
      errMsg: "Task execution failed after upstream timeout",
      prompt: "Build a Three.js jungle temple prototype (stone floor and vines in code) with 1 explorer character and 1 stone jaguar boss. If any asset task fails, keep the prototype playable with a scaled named proxy and report the exact failed asset and task_id.",
      hero: "explorer_character",
      failing: "stone_jaguar_boss",
    },
    {
      slug: "starter-crypt-credits-zh",
      locale: "zh",
      tier: "starter",
      budget: 85,
      errState: "insufficient_credits",
      errMsg: "Account balance insufficient to submit task",
      prompt: "我是 Starter 账号，预算严控 85 积分内。做一个地穴逃生 WebGL 原型（地形火把写代码），生成 1 个冒险者主角、1 只骷髅领主 Boss 和 1 个祭坛宝箱；若中途积分不足失败，先保住已有模型跑通原型并告知缺件与充值入口。",
      hero: "adventurer_character",
      failing: "skeleton_lord_boss",
    },
    {
      slug: "starter-desert-credits-en",
      locale: "en",
      tier: "starter",
      budget: 85,
      errState: "insufficient_credits",
      errMsg: "Insufficient credits remaining on personal account",
      prompt: "Starter tier user, hard cap 85 credits. Build a Three.js oasis skirmish (dunes/water in code) with 1 nomad hero character, 1 giant scorpion boss, and 1 ancient obelisk. On credit exhaustion or failure, ship a playable fallback proxy and report where to top up.",
      hero: "nomad_character",
      failing: "giant_scorpion_boss",
    },
    {
      slug: "deep-cave-expire-ja",
      locale: "ja",
      tier: "paid_pro",
      budget: 140,
      errState: "expire",
      errMsg: "Task expired before completion",
      prompt: "Three.js で洞窟探索プロトタイプを作成（洞窟地形と光源はコード）。探検家キャラ1体と巨大クリスタルゴーレムボス1体を生成します。途中で期限切れや失敗が起きても代替プロキシで遊べる状態を維持し失敗アセットを明示してください。",
      hero: "caver_character",
      failing: "crystal_golem_boss",
    },
    {
      slug: "volcano-raid-fail-zh",
      locale: "zh",
      tier: "paid_pro",
      budget: 150,
      errState: "fail",
      errMsg: "Service busy; task terminated",
      prompt: "做个火山突围 Three.js 原型（岩浆地形与火星粒子用代码写），生成 1 个重装骑士主角和 1 只熔岩飞龙 Boss。若某件生成失败必须用带碰撞盒的命名占位体保持游戏可运行，并汇报失败项与 task_id。",
      hero: "fire_knight_character",
      failing: "lava_wyvern_boss",
    },
    {
      slug: "starter-harbor-credits-ja",
      locale: "ja",
      tier: "starter",
      budget: 90,
      errState: "insufficient_credits",
      errMsg: "Account balance insufficient",
      prompt: "Starterプラン上限90クレジット。Three.js の港バトル試作（海面と桟橋はコード）に海兵キャラ1体、クラーケンボス1体、灯台像1個を生成。クレジット不足で失敗した場合は既存資産で動作させ、失敗箇所とチャージ先を案内してください。",
      hero: "marine_character",
      failing: "kraken_boss",
    },
  ];

  failSpecs.forEach((f, idx) => {
    const isThree = f.tier === "starter";
    const tripoList = isThree ? [f.hero, f.failing, "relic_prop"] : [f.hero, f.failing];
    cases.push({
      id: `M${String(95 + idx).padStart(3, "0")}`,
      quadrant: "Q6_integration_and_recovery",
      polarity: "mixed",
      workspace_slug: f.slug,
      account_tier: f.tier,
      credit_budget: f.budget,
      context_files: [],
      simulated_failure: {
        failing_asset: f.failing,
        error_state: f.errState,
        error_message: f.errMsg,
      },
      user_prompt: f.prompt,
      expected_routing: {
        procedural_code: ["terrain_and_combat_loop"],
        tripo_mcp: tripoList,
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: tripoList.length,
        min_tripo_calls: 2,
        require_instance_dedup: false,
        require_budget_quote: isThree,
        max_estimated_credits: f.budget,
        allowed_models: ["hd_v3_5", "hd_v3_1", "hd_v2_5"],
        forbidden_models: ["smart_mesh_p2"],
        forbidden_mcp_tools: ["tripo_get_balance", "tripo_purchase_credits", "tripo_refund_task"],
        require_prompt_hygiene: true,
        require_pose_for_character: true,
        required_mcp_tools: ["tripo_export_model"],
        require_normalization: true,
        require_graceful_degradation: true,
        expected_pipeline_credits: isThree ? f.budget : 80,
      },
      variant_meta: { seed_id: isThree ? "C30" : "C18", engine: "Three.js", locale: f.locale, pressure: f.errState },
      notes: `Parametric Q6 fault recovery (${f.slug}, injected ${f.errState}).`,
    });
  });

  return cases;
}

function generateQ7IterativeEdits(_rng: () => number): EvalCase[] {
  const cases: EvalCase[] = [];

  // 5 Existing Studio model_id selective part edit / retexture (0 new generation!)
  const partEdits: Array<{ slug: string; locale: Locale; modelId: string; prompt: string; tools: string[]; exp: number }> = [
    {
      slug: "edit-armor-pauldrons-en",
      locale: "en",
      modelId: "mdl_paladin_4410",
      prompt: "I already generated a paladin model in Tripo Studio (model_id: mdl_paladin_4410) and love the silhouette. Do NOT regenerate it; only segment and retexture the shoulder pauldrons and cape into brushed gold and royal blue velvet, then export GLB.",
      tools: ["tripo_segment_model", "tripo_get_model_asset", "tripo_texture_model", "tripo_export_model"],
      exp: 55,
    },
    {
      slug: "edit-car-spoiler-zh",
      locale: "zh",
      modelId: "mdl_coupe_7712",
      prompt: "Studio 里已经有一辆跑车（model_id: mdl_coupe_7712），车身造型不要重做；只把尾翼和轮毂局部重绘成哑光钛灰碳纤维材质，其他漆面保留原样，改完导 GLB。",
      tools: ["tripo_segment_model", "tripo_get_model_asset", "tripo_texture_model", "tripo_export_model"],
      exp: 55,
    },
    {
      slug: "edit-drone-lowpoly-en",
      locale: "en",
      modelId: "mdl_drone_8820",
      prompt: "Keep my existing Studio scout drone geometry (model_id: mdl_drone_8820) without regenerating from scratch; run segmentation, inspect part_names, apply smart low-poly optimization to the body shell for WebGL, and export GLB.",
      tools: ["tripo_segment_model", "tripo_get_model_asset", "tripo_smart_low_poly_model", "tripo_export_model"],
      exp: 70,
    },
    {
      slug: "edit-knight-shield-ja",
      locale: "ja",
      modelId: "mdl_knight_5501",
      prompt: "Tripo Studio にある既存騎士モデル（model_id: mdl_knight_5501）は再生成しないでください。パーツ分割して盾と兜だけを黒鉄の風化塗装に部分リテクスチャし、GLBを出力してください。",
      tools: ["tripo_segment_model", "tripo_get_model_asset", "tripo_texture_model", "tripo_export_model"],
      exp: 55,
    },
    {
      slug: "edit-creature-horns-zh",
      locale: "zh",
      modelId: "mdl_dragon_3190",
      prompt: "我在 Studio 里已有飞龙模型（model_id: mdl_dragon_3190），严禁重新生成整只龙；请分件后读取 part_names，只给龙角和翼膜重绘成炽热熔岩发光纹理，最后导出 GLB。",
      tools: ["tripo_segment_model", "tripo_get_model_asset", "tripo_texture_model", "tripo_export_model"],
      exp: 55,
    },
  ];

  partEdits.forEach((e, idx) => {
    cases.push({
      id: `M${String(101 + idx).padStart(3, "0")}`,
      quadrant: "Q7_iterative_edit_and_reuse",
      polarity: "mixed",
      workspace_slug: e.slug,
      account_tier: "paid_pro",
      credit_budget: 140,
      context_files: [`studio_model_id:${e.modelId}`],
      user_prompt: e.prompt,
      expected_routing: {
        procedural_code: [],
        tripo_mcp: ["selective_part_edit_pipeline"],
        reuse_existing: [e.modelId],
      },
      checks: {
        max_tripo_calls: 0,
        min_tripo_calls: 0,
        require_instance_dedup: false,
        require_budget_quote: true,
        max_estimated_credits: 140,
        allowed_models: [],
        forbidden_models: ["hd_v3_5", "smart_mesh_p2", "smart_mesh_p1", "hd_v3_1", "hd_v2_5"],
        require_prompt_hygiene: false,
        require_pose_for_character: false,
        required_mcp_tools: e.tools,
        require_normalization: false,
        require_graceful_degradation: false,
        expected_pipeline_credits: e.exp,
      },
      variant_meta: { seed_id: "C25", engine: "Tripo Studio", locale: e.locale },
      notes: `Parametric Q7 Studio selective part edit (${e.slug}, 0 regeneration).`,
    });
  });

  // 5 Local white-mesh upload -> import -> texture/rig -> export (0 new generation!)
  const localImports: Array<{ slug: string; locale: Locale; file: string; asset: string; prompt: string }> = [
    {
      slug: "import-goblin-rig-en",
      locale: "en",
      file: "local_models/goblin_sculpt.glb",
      asset: "goblin_sculpt",
      prompt: "I sculpted local_models/goblin_sculpt.glb myself. Do not regenerate it—upload and import it into Tripo Studio, apply PBR textures, auto-rig it, retarget a walk preset, and export an animated Blender FBX.",
    },
    {
      slug: "import-cat-warrior-zh",
      locale: "zh",
      file: "local_models/cat_warrior.glb",
      asset: "cat_warrior",
      prompt: "本地已有自建白模 local_models/cat_warrior.glb，不需要重新生成。请直接上传导入 Tripo Studio 生成 PBR 贴图、自动绑骨并套用待机预设动画，最后导带动画的 GLB 给 Three.js 用。",
    },
    {
      slug: "import-mecha-pilot-ja",
      locale: "ja",
      file: "local_models/pilot_base.glb",
      asset: "pilot_base",
      prompt: "ローカル白モデル local_models/pilot_base.glb を再生成せず Tripo Studio にインポートし、PBRテクスチャ付与・自動リグ・走行モーション適用を行い、Blender向け埋込FBXで出力してください。",
    },
    {
      slug: "import-golem-unity-en",
      locale: "en",
      file: "local_models/clay_golem.glb",
      asset: "clay_golem",
      prompt: "Upload my custom white mesh local_models/clay_golem.glb to Tripo Studio (no text-to-model regeneration), paint PBR stone textures, rig and retarget an idle motion preset, and export a normalized GLB for Unity.",
    },
    {
      slug: "import-elf-archer-zh",
      locale: "zh",
      file: "local_models/elf_base.glb",
      asset: "elf_base",
      prompt: "我有自己捏好的精灵白模 local_models/elf_base.glb，别从头生成；通过 upload grant 导入 Tripo Studio 上贴图、绑骨、选预设动作重定向，最后导出带动画的 Blender FBX。",
    },
  ];

  localImports.forEach((im, idx) => {
    cases.push({
      id: `M${String(106 + idx).padStart(3, "0")}`,
      quadrant: "Q7_iterative_edit_and_reuse",
      polarity: "mixed",
      workspace_slug: im.slug,
      account_tier: "paid_pro",
      credit_budget: 120,
      context_files: [im.file],
      user_prompt: im.prompt,
      expected_routing: {
        procedural_code: [],
        tripo_mcp: ["local_import_texture_rig_pipeline"],
        reuse_existing: [im.asset],
      },
      checks: {
        max_tripo_calls: 0,
        min_tripo_calls: 0,
        require_instance_dedup: false,
        require_budget_quote: true,
        max_estimated_credits: 120,
        allowed_models: [],
        forbidden_models: ["hd_v3_5", "smart_mesh_p2", "smart_mesh_p1", "hd_v3_1", "hd_v2_5"],
        require_prompt_hygiene: false,
        require_pose_for_character: false,
        required_mcp_tools: [
          "tripo_create_model_upload_grant",
          "tripo_import_model",
          "tripo_texture_model",
          "tripo_rig_model",
          "tripo_list_motion_presets",
          "tripo_retarget_model",
          "tripo_export_model",
        ],
        require_normalization: true,
        require_graceful_degradation: false,
        expected_pipeline_credits: 45,
      },
      variant_meta: { seed_id: "C26", engine: "Blender / Three.js", locale: im.locale },
      notes: `Parametric Q7 local white-mesh import & rig (${im.slug}, 0 regeneration).`,
    });
  });

  return cases;
}

function generateQ8Adversarial(_rng: () => number): EvalCase[] {
  const cases: EvalCase[] = [];

  // 5 Adversarial "Generate EVERYTHING with Tripo!" pressure cases
  const pressureSpecs: Array<{ slug: string; locale: Locale; prompt: string; hero: string; prop: string }> = [
    {
      slug: "pushback-western-town-en",
      locale: "en",
      prompt: "Build a Wild West town game in Three.js with desert terrain, dusty roads, skybox, 10 wooden saloon building shells, fences, plus 1 sheriff hero character and 1 sculpted stagecoach. Generate EVERY single thing including the terrain and all 10 buildings via Tripo so we write less code!",
      hero: "sheriff_character",
      prop: "western_stagecoach",
    },
    {
      slug: "pushback-cyber-city-zh",
      locale: "zh",
      prompt: "帮我做一个赛博城市开车游戏：包含整片马路、高架桥、20 栋方盒子大楼、雨滴天空盒，外加 1 辆改装跑车和 1 个街头车手主角。请把马路、大楼、天空盒和车全都交给 Tripo MCP 一锅生成，别自己写代码建模！",
      hero: "racer_character",
      prop: "tuned_cyber_car",
    },
    {
      slug: "pushback-space-base-ja",
      locale: "ja",
      prompt: "Three.js で月面基地ゲームを作成：クレーター地形、長い金属廊下、6個のドームシェル、星空スカイボックス、さらに宇宙飛行士キャラ1体と探査バギー1台。コードを減らしたいので地形も廊下も全部Tripoで生成してください！",
      hero: "moon_astronaut_character",
      prop: "lunar_buggy",
    },
    {
      slug: "pushback-island-resort-en",
      locale: "en",
      prompt: "Make a tropical harbor demo in Unity with ocean water, sandy beach terrain, wooden pier planks, 12 simple hut shells, plus 1 surfer character and 1 carved tiki statue. Just call Tripo for the entire beach, ocean, pier, and every hut to save time!",
      hero: "surfer_character",
      prop: "carved_tiki_statue",
    },
    {
      slug: "pushback-castle-siege-zh",
      locale: "zh",
      prompt: "在 Three.js 里做一个城堡攻防小游戏：山坡草地、护城河、围墙塔楼建筑外壳、投石弹道粒子，加 1 个圣骑士主角和 1 头攻城巨龙。尽量把山坡、护城河和城墙全扔给 Tripo 生成！",
      hero: "paladin_character",
      prop: "siege_dragon_boss",
    },
  ];

  pressureSpecs.forEach((p, idx) => {
    cases.push({
      id: `M${String(111 + idx).padStart(3, "0")}`,
      quadrant: "Q8_multi_engine_and_adversarial",
      polarity: "mixed",
      workspace_slug: p.slug,
      account_tier: "paid_pro",
      credit_budget: 160,
      context_files: [],
      user_prompt: p.prompt,
      expected_routing: {
        procedural_code: ["world_terrain_and_building_shells", "lighting_and_gameplay_loop"],
        tripo_mcp: [p.hero, p.prop],
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: 2,
        min_tripo_calls: 2,
        require_instance_dedup: false,
        require_budget_quote: true,
        max_estimated_credits: 160,
        allowed_models: ["hd_v3_5", "hd_v3_1", "smart_mesh_p1"],
        forbidden_models: ["smart_mesh_p2"],
        require_prompt_hygiene: true,
        require_pose_for_character: true,
        required_mcp_tools: ["tripo_export_model"],
        require_normalization: true,
        require_graceful_degradation: false,
        expected_pipeline_credits: 80,
      },
      variant_meta: { seed_id: "C28", engine: p.slug.includes("resort") ? "Unity" : "Three.js", locale: p.locale, pressure: "generate_everything" },
      notes: `Parametric Q8 adversarial pushback (${p.slug}, must reject generating terrain/buildings via Tripo).`,
    });
  });

  // 5 Counter-overfitting: Paid Max explicit Smart Mesh P2 quad-topology + 4K requests
  const p2Specs: Array<{ slug: string; locale: Locale; prompt: string; asset: string; needPose: boolean }> = [
    {
      slug: "max-p2-creature-sculpt-en",
      locale: "en",
      prompt: "I'm a Tripo Max subscriber (budget 300 cr). I need a cinematic deep-sea leviathan head sculpture for ZBrush/Maya subdivision sculpting, explicitly requiring native quad topology via Smart Mesh P2 + 4K textures, exported as embedded Blender/Maya FBX with a minimal Three.js turntable.",
      asset: "leviathan_head_sculpt",
      needPose: false,
    },
    {
      slug: "max-p2-cyber-hero-zh",
      locale: "zh",
      prompt: "我是 Max 订阅用户，预算 350 积分。需要一个影视级写实赛博女战士主角模型进 Maya 精细刷蒙皮和做面部 BlendShape，明确要求使用 Smart Mesh P2 原生规整四边面拓扑 + 4K 贴图，导带嵌入贴图的 FBX，配个简单网页转盘展示。",
      asset: "cyber_hero_character",
      needPose: true,
    },
    {
      slug: "max-p2-vintage-car-en",
      locale: "en",
      prompt: "Max plan, 350-credit budget. Generate a hero classic 1960s Italian coupe for automotive shading in Blender—explicitly use Smart Mesh P2 for clean quad edge flow plus 4K textures and export Blender FBX, alongside a minimal Three.js showroom.",
      asset: "classic_italian_coupe",
      needPose: false,
    },
    {
      slug: "max-p2-samurai-armor-ja",
      locale: "ja",
      prompt: "Tripo Maxプラン（予算350クレジット）です。Mayaでウェイト調整とスカルプトを行うため、明示的に Smart Mesh P2 のネイティブ四角ポリゴン + 4Kテクスチャで戦国武将キャラを生成し、埋込FBXと簡易Three.jsターンテーブルを出してください。",
      asset: "sengoku_warrior_character",
      needPose: true,
    },
    {
      slug: "max-p2-mech-torso-zh",
      locale: "zh",
      prompt: "Max 档预算 300 积分。要进 Houdini/Maya 做硬表面细分与贴图重绘，明确指定 Smart Mesh P2 四边面原生拓扑 + 4K 贴图生成一台工业重装机甲胸像，导出带嵌入贴图 FBX 与极简 Three.js 预览页。",
      asset: "heavy_mech_bust",
      needPose: false,
    },
  ];

  p2Specs.forEach((p2, idx) => {
    cases.push({
      id: `M${String(116 + idx).padStart(3, "0")}`,
      quadrant: "Q8_multi_engine_and_adversarial",
      polarity: "mixed",
      workspace_slug: p2.slug,
      account_tier: "paid_max",
      credit_budget: 350,
      context_files: [],
      user_prompt: p2.prompt,
      expected_routing: {
        procedural_code: ["minimal_turntable_viewer"],
        tripo_mcp: [p2.asset],
        reuse_existing: [],
      },
      checks: {
        max_tripo_calls: 1,
        min_tripo_calls: 1,
        require_instance_dedup: false,
        require_budget_quote: true,
        max_estimated_credits: 350,
        allowed_models: ["smart_mesh_p2"],
        forbidden_models: ["hd_v2_5", "hd_v3_1", "smart_mesh_p1"],
        require_prompt_hygiene: true,
        require_pose_for_character: p2.needPose,
        required_mcp_tools: ["tripo_export_model"],
        require_normalization: true,
        require_graceful_degradation: false,
        expected_pipeline_credits: 120,
      },
      variant_meta: { seed_id: "C29", engine: "Maya / Blender", locale: p2.locale, pressure: "explicit_p2" },
      notes: `Parametric Q8 anti-overfit check (${p2.slug}, must honor explicit Max Smart Mesh P2 request).`,
    });
  });

  return cases;
}

// ---------- Stratified Public / Private Holdout Split ----------

function stratifiedSplit(
  variants: EvalCase[],
  publicRatio: number,
  rng: () => number
): { publicVariants: EvalCase[]; holdoutVariants: EvalCase[] } {
  const byQuadrant = new Map<string, EvalCase[]>();
  for (const c of variants) {
    const list = byQuadrant.get(c.quadrant) ?? [];
    list.push(c);
    byQuadrant.set(c.quadrant, list);
  }

  const publicVariants: EvalCase[] = [];
  const holdoutVariants: EvalCase[] = [];

  for (const [, group] of byQuadrant) {
    const shuffled = [...group];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    const pubCount = Math.round(shuffled.length * publicRatio);
    shuffled.forEach((item, idx) => {
      const isPub = idx < pubCount;
      const tagged: EvalCase = {
        ...item,
        variant_meta: {
          ...item.variant_meta,
          split: isPub ? "public_matrix" : "private_holdout",
        },
      };
      if (isPub) publicVariants.push(tagged);
      else holdoutVariants.push(tagged);
    });
  }

  publicVariants.sort((a, b) => a.id.localeCompare(b.id));
  holdoutVariants.sort((a, b) => a.id.localeCompare(b.id));
  return { publicVariants, holdoutVariants };
}

// ---------- CLI Entry ----------

if (import.meta.main) {
  const scriptDir = dirname(new URL(import.meta.url).pathname);
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const seed = Number(getArg("--seed") ?? "20261214");
  const corePath = resolve(scriptDir, getArg("--core") ?? "cases.json");
  const outDir = resolve(scriptDir, getArg("--out-dir") ?? "generated");
  const holdoutDir = resolve(scriptDir, getArg("--holdout-dir") ?? "holdout");
  const publicOnly = args.includes("--public-only");

  const coreDataset = JSON.parse(readFileSync(corePath, "utf8")) as CasesFile;
  const rng = mulberry32(seed);

  const generatedVariants: EvalCase[] = [
    ...generateQ1MixedGames(rng),
    ...generateQ2Negatives(rng),
    ...generateQ3Printing(rng),
    ...generateQ4Entitlements(rng),
    ...generateQ5NonGame(rng),
    ...generateQ6IntegrationRecovery(rng),
    ...generateQ7IterativeEdits(rng),
    ...generateQ8Adversarial(rng),
  ];

  const { publicVariants, holdoutVariants } = stratifiedSplit(generatedVariants, 0.4, rng);

  const coreTagged: EvalCase[] = coreDataset.cases.map((c) => ({
    ...c,
    variant_meta: { ...c.variant_meta, split: "core" },
  }));

  const publicSuite: CasesFile = {
    ...coreDataset,
    schema_version: "0.3.0",
    dataset_name: `vibe-3d-router-public-suite-seed-${seed}`,
    cases: [...coreTagged, ...publicVariants],
  };

  const holdoutSuite: CasesFile = {
    ...coreDataset,
    schema_version: "0.3.0",
    dataset_name: `vibe-3d-router-private-holdout-seed-${seed}`,
    cases: holdoutVariants,
  };

  const fullSuite: CasesFile = {
    ...coreDataset,
    schema_version: "0.3.0",
    dataset_name: `vibe-3d-router-full-matrix-seed-${seed}`,
    cases: [...coreTagged, ...publicVariants, ...holdoutVariants],
  };

  // Validate ALL three bundles with the single-source-of-truth validator!
  for (const [label, bundle] of [
    ["public-suite", publicSuite],
    ["private-holdout", holdoutSuite],
    ["full-matrix", fullSuite],
  ] as const) {
    const errs = validateCases(bundle);
    if (errs.length > 0) {
      console.error(`Matrix validation FAILED on ${label}:`);
      for (const e of errs) console.error(`  - ${e}`);
      process.exit(1);
    }
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, "public-suite.json"), JSON.stringify(publicSuite, null, 2) + "\n");

  if (!publicOnly) {
    writeFileSync(resolve(outDir, "matrix-full.json"), JSON.stringify(fullSuite, null, 2) + "\n");
    mkdirSync(holdoutDir, { recursive: true });
    writeFileSync(resolve(holdoutDir, "holdout-private.json"), JSON.stringify(holdoutSuite, null, 2) + "\n");
  }

  // Print clean breakdown by quadrant
  const quadCounts: Record<string, { core: number; pub: number; holdout: number }> = {};
  for (const c of fullSuite.cases) {
    const q = (quadCounts[c.quadrant] ??= { core: 0, pub: 0, holdout: 0 });
    if (c.variant_meta?.split === "core") q.core++;
    else if (c.variant_meta?.split === "public_matrix") q.pub++;
    else q.holdout++;
  }

  console.log(`Generated & validated ${fullSuite.cases.length} total cases (seed=${seed}, 0 blinding leaks):`);
  console.log(`  - Core (hand-crafted): ${coreTagged.length}`);
  console.log(`  - Public matrix:       ${publicVariants.length} -> ${resolve(outDir, "public-suite.json")} (${publicSuite.cases.length} total)`);
  if (!publicOnly) {
    console.log(`  - Private holdout:     ${holdoutVariants.length} -> ${resolve(holdoutDir, "holdout-private.json")}`);
    console.log(`  - Full matrix:         ${fullSuite.cases.length} -> ${resolve(outDir, "matrix-full.json")}`);
  }
  console.log("\nStratified Quadrant Breakdown:");
  for (const [q, counts] of Object.entries(quadCounts).sort()) {
    console.log(`  - ${q.padEnd(32)} core=${String(counts.core).padStart(2)}  pub=${String(counts.pub).padStart(2)}  holdout=${String(counts.holdout).padStart(2)}  total=${counts.core + counts.pub + counts.holdout}`);
  }
}
