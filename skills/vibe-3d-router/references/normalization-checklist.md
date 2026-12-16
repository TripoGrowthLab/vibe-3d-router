# Post-Import Normalization Checklist

Apply these 4 deterministic checks whenever bringing a Tripo-exported model into Three.js, Blender, Unity, or a 3D print slicer.

## 1. Three.js / WebGL Loader Pattern

```ts
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

export function normalizeAsset(
  root: THREE.Object3D,
  opts: { targetSize: number; axis: "x" | "y" | "z"; yawOffsetRad?: number }
): THREE.Group {
  const wrapper = new THREE.Group();
  wrapper.add(root);

  if (opts.yawOffsetRad) {
    root.rotation.y += opts.yawOffsetRad; // Align model front to +Z
  }

  wrapper.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrapper);
  const size = new THREE.Vector3();
  box.getSize(size);

  const current = Math.max(size[opts.axis], 1e-5);
  const scale = opts.targetSize / current;
  root.scale.multiplyScalar(scale);

  // Recompute bounds after scaling and place feet/base at y_min = 0, centered on X/Z
  wrapper.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(wrapper);
  const center = new THREE.Vector3();
  scaledBox.getCenter(center);

  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y -= scaledBox.min.y;

  return wrapper;
}
```

### Runtime WebGL & Mobile Budgets (Reference Defaults)
- **Desktop WebGL / PC hero (1–3 assets)**: `<= 60k–100k` triangles, `<= 2K` textures (`Meshopt` + `KTX2` / compressed WebP when shipping publicly).
- **Mobile WebGL / mini-games / high-instance props (`>= 10` on-screen copies, e.g., 30 forest trees or 40 enemy mobs)**: `<= 5k–15k` triangles per unique mesh (`hd_v3_1`/`hd_v3_5` + Retopology / `tripo_smart_low_poly_model`, or `smart_mesh_p1`), rendered via `THREE.InstancedMesh` / Unity GPU Instancing.
- **Production DCC-editable / VRM animated hero (paid tier, comfortable budget)**: `smart_mesh_p2` (≤ 50K tris / 25K native quads, clean joint edge loops).
- **Local fallback decimation** (e.g., `basic` tier `hd_v2_5` or oversized exported GLB):
  ```sh
  gltf-transform simplify input.glb output_lowpoly.glb --ratio 0.25 --error 0.01
  ```

## 2. Blender / Maya DCC Handoff & Meshopt Check
- Preferred export for Blender with textures: `tripo_export_model` with `format: "fbx"`, `fbx_preset: "blender"`, `texture_packaging: "embedded"`.
- Even for **import-then-export DCC pipelines** (`tripo_create_model_upload_grant` → `tripo_import_model` → texture/rig/retarget → FBX export), verify all 4 checks on re-import: real-world metric scale, ground contact at `z_min = 0` (Blender Z-up), consistent forward facing, and embedded textures + armature animation playback.
- If importing GLB into a Blender version without `EXT_meshopt_compression` support, decode a copy first:
  ```bash
  gltf-transform copy model_meshopt.glb model_decoded.glb
  ```
- Remember Blender uses **Z-up** (ground contact at `z_min = 0`), while Three.js / glTF uses **Y-up** (`y_min = 0`). Keep Normal/Roughness/Metallic maps set to `Non-Color`.

## 3. 3D Printing (STL / 3MF) Check
- Scale bounding box to exact target millimeters (e.g., `100 mm` tall figurine).
- Flatten only the build-plate contact base; preserve intentional sculptural openings (such as open mouth teeth gaps or arches).
- Verify manifold/watertight status and first-layer footprint in the slicer before printing.
