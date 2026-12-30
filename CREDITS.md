# Credits and licenses of outside files

| File | What | Author | License |
|---|---|---|---|
| `assets/models/robot.glb` | "RobotExpressive" character with skeletal animations (Idle, Walking, Punch, Death and more); the units of the 3D view | Tomás Laulhé ([Quaternius](https://quaternius.com)); morph targets and glTF conversion by Don McCurdy; taken from the three.js repository (`examples/models/gltf/RobotExpressive`, r188) | CC0 1.0 (public domain) |
| `js/vendor/three/` | three.js 0.188.0 (`three.core.js`, `three.module.js`, `GLTFLoader`, `BufferGeometryUtils`, `SkeletonUtils`), minified with esbuild, otherwise unchanged | three.js authors | MIT (`js/vendor/three/LICENSE`) |

Everything else in the 3D view (terrain, trees, rocks, crystals, keep, barracks, towers, flags, the pick, spear and
shield) is made in `js/ui/three-view.js` from simple shapes. The 2D and 2.5D art is drawn in code as well.
