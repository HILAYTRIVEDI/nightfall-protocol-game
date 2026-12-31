# Credits & Licences — Nightfall Protocol 

Licences of everything bundled into the game. Models and surfaces from [Poly Haven](https://polyhaven.com/license) are CC0.

## 1. Currently Shipped in Nightfall Protocol (existing)
| Asset | Source | Licence | Notes |
|---|---|---|---|
| Three.js r170 (`vendor/`) | three.js | MIT | Local offline copy |
| Web fonts (`vendor/`) | Existing project fonts (licence texts in `vendor/fonts/`) | OFL / Apache 2.0 | Offline copies in `vendor/` |
| Procedural textures, geometry, characters, audio (`js/`) | Original game code | Original | No external files |

## 2. People and zombies
Kowalski is `Security_Male_01` with its idle and talk movements from Microsoft Rocketbox, **MIT licence**, Copyright (c) 2020 Microsoft. The full notice is in `js/camp/people.js` and stays in the packed game.

Dr. Reyes is `Medical_Male_03` and Tessa is `Female_Adult_07`, each with idle and talk movements from the same library, under the same licence and notice.

The zombies are people from the same library: shamblers `Male_Adult_08`, `Male_Adult_14`, `Female_Adult_01`, `Female_Adult_05`; runners `Sports_Female_02`, `Male_Adult_16`; brute `Male_Adult_11`; stalker `Male_Adult_01` with the head of `Male_Adult_14`. All are under the same licence and notice. We changed their shape and repainted their pictures (`tools/zombie.mjs`).

## 3. First-person hands, sleeves and weapons (`js/camp/view-data.js`, made by `tools/viewmodel.mjs`)
| Asset | Source | Licence |
|---|---|---|
| Hands (`Male_Adult_08`, reshaped into grips, dirt and blood painted on) | Microsoft Rocketbox | MIT, notice in `js/camp/people.js` |
| Pistol `service_pistol` | Poly Haven | CC0 |
| Surfaces `european_walnut_veneer_05`, `rusty_metal_02`, `rough_linen` | Poly Haven | CC0 |
| Shotgun, lead pipe, jacket sleeve | Built in Blender for this game | Original |

