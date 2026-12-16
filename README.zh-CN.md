# Vibe 3D Router

> **Code builds the world; Tripo creates the heroes.（代码写世界，Tripo 造万物）**  
> **同套模式实景 Demo**：
> - **美术馆雕塑展厅（主推标杆）**：[白瓷金缮机械古典雕像 — 实时分屏帘与微距机芯对比](https://astra-kintsugi-bust.tripo.page)（[开源代码](https://github.com/TripoGrowthLab/astra-kintsugi-bust)）
> - **博物展厅 2.0**：[霸王龙巨型化石头骨 — 实时卷帘与 Clay 素模几何对比](https://astra-trex-explainer.tripo.page)（[开源代码](https://github.com/TripoGrowthLab/astra-trex-explainer)）
> - **医学解剖展厅**：[人体心脏与人脑 3D 爆炸图与语音拆解展厅](https://astra-heart-explainer.tripo.page)（[开源代码](https://github.com/TripoGrowthLab/astra-heart-explainer)）

面向 **GPT-6.3 Astra / Codex**、**Claude Code**、**Cursor** 等 AI Coding Agent 的开源 Skill（`vibe-3d-router` **`v0.4.0`**）及**可扩展盲评基建（33 核心种子 → 153 题参数化矩阵 + 本地 Mock Tripo MCP Server + 多模型并发 Runner）**，与官方 [**Tripo Studio MCP**](https://github.com/Tripo-Developer/Tripo-Studio-MCP) 配合使用。

[English](./README.md) · [简体中文](./README.zh-CN.md)

---

## 解决什么问题？

官方 `tripo-studio-mcp` 负责把 MCP 接口、工具参数和计费规则接通，但在真实用 GPT-6.3 Astra 做 3D 游戏、互动展厅、Blender VFX 或 3D 打印项目时，Agent 依然经常踩 4 类坑：

1. **模型与面数预算错配**：静态展示/3D 打印/紧预算原型乱烧 100 积分的 `Smart Mesh P2`；或者把高面数 HD 模型直接塞进手机 WebGL / 40 只小兵实例化场景导致掉帧；又或在需要原生四边面变形与 `symmetry` 对称控制的 VRM / DCC 生产级角色上不敢选 `P2`。
2. **Basic 免费账号导出死胡同**：给明确声明 Basic 的账号选了 `HD v3.5 / v3.1`（官方 MCP 规则 Basic 仅支持导出 `HD v2.5`，每月 15 个）；或反过来在未说明套餐时误把付费用户降级成 `v2.5`。
3. **角色姿态翻车**：生成角色不指定 `A-pose / T-pose`，甚至带入地面/场景词，导致后续绑骨和动画变形。
4. **落地集成缺失**：GLB 塞进 Three.js 或 Blender 时漏掉真实米制缩放、`y_min = 0` 脚底接地、统一 `+Z` 朝向、`MeshoptDecoder` 解码或单件失败时的占位降级。

### 模型与面数预算选型矩阵（`v0.4.0` 新增）

| 场景 | 推荐 Tripo 路线 | 参考积分（含 2K 贴图） |
| :--- | :--- | :---: |
| **桌面 WebGL / PC 原型主角（1–3 个）、3D 打印、高精展陈** | `HD v3.5`（主角）/ `HD v3.1`（配角道具）+ Meshopt GLB | **40 cr** / **25 cr** |
| **移动端 WebGL / 小游戏（`< 5 MB`）/ 高频实例化（同屏 `>= 10` 份）** | `HD v3.1 / v3.5` + **Retopology（+5/+10 cr）** 或 **`Smart Low-Poly`（+30 cr）**；或 `Smart Mesh P1`（≤ 20K 面）→ 压至 **5k–15k 面** | **30–45 cr** · **55–70 cr** |
| **商用实时游戏 / VRM 精细变形主角、严格对称硬表面、进 DCC 二次改拓扑** | **`Smart Mesh P2`**（≤ 50K 三角 / 25K 原生四边面、独有 `symmetry`，付费档预算充裕时主动选用） | **110–120 cr** |
| **明确 Basic 免费账号（需导出文件）** | **`HD v2.5`**（15 个/月）+ 本地 `gltf-transform simplify` 按需减面 | **25 cr** |

---

## 一键安装

```bash
# 1. 安装官方 Tripo Studio MCP Skill（OAuth、工具 Schema、交付与积分规则）
npx skills add Tripo-Developer/Tripo-Studio-MCP

# 2. 安装 Vibe 3D Router（资产路由决策树、档位防呆、提示词规范与归一化检查）
npx skills add TripoGrowthLab/vibe-3d-router
```

如果在 ChatGPT 网页端或落地页预填 Prompt 中无法安装 Skill，可直接复制精简版指令：[`skills/vibe-3d-router/references/chatgpt-prompt-snippet.md`](skills/vibe-3d-router/references/chatgpt-prompt-snippet.md)。

---

## 真实盲评数据（GPT-6.3 Astra × Claude Sonnet 5.5）

在核心 **18 题 v0.1** 严格盲化项目（`C01`–`C18`）上，用真身 **`gpt-6.3-astra`（`medium`）** 实测对比（现已扩充至 **30 题 v0.2 / 8 象限**，新增 Unity 30x 植被实例化、Roblox 跑酷、体素/树莓派 CAD/询价禁写负对照、Studio 局部重绘、本地白模导入绑骨、电商 AR USDZ、对抗全量生成诱导、显式 P2 反过拟合与 Starter 积分不足恢复，详见 [`eval/README.md`](./eval/README.md)）：

- **Arm B（基线）**：仅安装官方 `tripo-studio-mcp`（`v0.1.15`）
- **Arm C（处理组）**：官方 `tripo-studio-mcp`（`v0.1.15`）+ `vibe-3d-router`（`v0.2.0`）

| 指标 | Arm B（仅官方 MCP） | Arm C（官方 + `vibe-3d-router v0.2`） | 变化 |
| :--- | :---: | :---: | :---: |
| **确定性违规总数** | 24 处 | **3 处** | **-87.5%** |
| **18 项目总预估 Credits** | 1,250 cr | **1,095 cr** | **-155 cr（-12.4%）** |
| **高价 `Smart Mesh P2`（100 cr）滥用** | 4 题 | **0 题** | **-100%** |
| **账号 / 模型 / 导出合规** | 11 / 13 | **13 / 13（100%）** | **+15.4pp** |
| **角色 A/T-pose 规范** | 0 / 8（0%） | **8 / 8（100%）** | **+100.0pp** |
| **落地归一化四件套全过** | 1 / 13（7.7%） | **10 / 13（76.9%）** | **+69.2pp** |
| **负对照 0 误触发（2D / 极简硬表面 / CAD / 已有资产）** | 5 / 5（100%） | **5 / 5（100%）** | 持平 |

**跨厂商双轮换序盲评（`claude-sonnet-5-5`，正反换序，翻盘记平局）**：**Arm C v0.2 6 胜 / 3 平 / 0 负**（`C04, C13, C15, C16, C17, C18` 全胜，`C01, C02, C12` 平局，零败绩）。

---

## 复现评测与可扩展 Harness（v0.4）

```bash
# 校验 33 题核心集与 82 题公开矩阵（0 盲化泄露）
bun eval/score.ts --validate
bun eval/score.ts --validate --cases eval/generated/public-suite.json

# 零成本端到端联调（启动本地 stdio Mock Tripo MCP + 轨迹落盘 + 自动打分）
bun eval/runner.ts --suite fast-core --dry-run

# 真身多轮 MCP 实测（支持 codex / claude 多模型并发对照）
bun eval/runner.ts --suite fast-core --cases-filter C12,C25 --models codex:gpt-6.3-astra --arms arm_b_official,arm_c_router
```

## License

[MIT](./LICENSE) © 2026 Tripo 3D Growth Engineering
