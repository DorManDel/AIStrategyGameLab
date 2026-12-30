# Credits and licenses of outside files

| File | What | Author | License |
|---|---|---|---|
| `assets/models/robot.glb` | "RobotExpressive" character with skeletal animations (Idle, Walking, Punch, Death and more); the units of the 3D view | Tomás Laulhé ([Quaternius](https://quaternius.com)); morph targets and glTF conversion by Don McCurdy; taken from the three.js repository (`examples/models/gltf/RobotExpressive`, r188) | CC0 1.0 (public domain) |
| `assets/kaykit/characters/Knight.glb`, `Barbarian.glb` | Knight (Soldiers) and Barbarian (Workers) with skeletal animations; slimmed to the 12 animations used, otherwise unchanged | Kay Lousberg ([KayKit Adventurers Character Pack 1.0](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0)) | CC0 1.0 (`assets/kaykit/LICENSE-adventurers.txt`) |
| `assets/kaykit/medieval/` | Castle, barracks and towers (blue and red), trees, rocks, water plants, tent and crate, with their shared texture | Kay Lousberg ([KayKit Medieval Hexagon Pack 1.0](https://github.com/KayKit-Game-Assets/KayKit-Medieval-Hexagon-Pack-1.0)) | CC0 1.0 (`assets/kaykit/LICENSE-medieval-hexagon.txt`) |
| `js/vendor/three/` | three.js 0.188.0 (`three.core.js`, `three.module.js`, `GLTFLoader`, `BufferGeometryUtils`, `SkeletonUtils`), minified with esbuild, otherwise unchanged | three.js authors | MIT (`js/vendor/three/LICENSE`) |

The ground tiles, water, gold crystals, routes and effects of the 3D view are made in `js/ui/three-view.js`; the
simple-shape buildings, trees and the robot are the fallback if a model file cannot be loaded. The 2D and 2.5D art is drawn in code as well.
