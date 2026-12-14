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

### Runtime WebGL Budgets (Reference Defaults)
- **Hero character / vehicle**: `<= 60k–100k` triangles, `<= 2K` textures (`KTX2` / compressed WebP when shipping publicly).
- **Repeated props**: generate 1 unique mesh and render via `THREE.InstancedMesh`.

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
