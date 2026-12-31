# Nightfall Protocol

A 3D zombie survival horror game that runs in your browser. One file, no install, no internet needed.

![Night in District 4: a brute caught in the torchlight, shotgun raised](screenshots/night.jpg)

The army will burn District 4 in nineteen days, because nobody inside has answered the radio. You are David Mercer, a power lineman locked in with the dead. Find the four missing radio pieces, make the call, and find out what happened to your wife and daughter. When the siren sounds, get back under the lights.

## Play

**[Play it in your browser](https://hilaytrivedi.github.io/nightfall-protocol-game/)**

Or play offline:

1. Get the files:
   ```
   git clone https://github.com/HILAYTRIVEDI/nightfall-protocol-game.git
   ```
   No git? Click **Code → Download ZIP** above and unzip it.
2. Double-click **`Nightfall Protocol.html`**.

Loading takes about 10 to 30 seconds, because the city, the zombies and most of the sound are built by code while you wait. Use headphones.

**You need:** a computer with a mouse and keyboard, and a current version of Chrome, Edge, Firefox or Safari. There is no phone or gamepad support.

## Screenshots

| | |
|---|---|
| ![Foggy street by day](screenshots/day.jpg) Day: search the streets | ![Red dusk over the camp gate](screenshots/dusk.jpg) Dusk: 35 seconds to get back |
| ![The survivor camp at night](screenshots/shelter.jpg) The shelter: keep the generator running | ![Third-person view at night](screenshots/third.jpg) Third person: press V |

![Title screen with controls](screenshots/title.jpg)

## Controls

| Key | Action | Key | Action |
|---|---|---|---|
| `W A S D` | Move | `E` | Interact (hold for crates and the generator) |
| `Shift` | Sprint (loud) | `F` | Flashlight |
| `C` / `Ctrl` | Crouch (quiet) | `G` | Throw flare |
| `Space` | Jump, vault | `H` | Use medkit |
| Left / right mouse | Attack / aim | `J` / `Tab` | Journal and map |
| `R` | Reload | `V` / `Q` | First or third person / swap shoulder |
| `1` `2` `3` | Weapons | `M`, `P` / `Esc` | Mute, pause |

## Surviving

- Start at the notice board by the shelter door. The journal keeps your current lead.
- UV light keeps the night hunters out. It needs the generator, and the generator needs scrap.
- Noise carries. Gunshots and sprinting bring company.
- Trade zombie parts with the survivors for ammo, medkits and flares.
- The game saves every morning. After you die you can go back to the last checkpoint or start over.

## If it runs slowly

- Pick **Low** or **Medium** on the title or pause screen. Every setting also adjusts its sharpness by itself to stay smooth.
- Check that hardware acceleration is on in your browser settings.
- Plug the laptop in and turn off low power mode.

On a MacBook Air M2, High runs at 57 to 59 fps in ordinary night play and drops to about 48 when a big horde surrounds you. It has been tested on macOS in Chrome, Firefox and WebKit (Safari's engine). It has not been tested on Windows or Linux yet; please open an issue if something breaks.

## For developers

The source is plain JavaScript modules in `js/`, using Three.js r170. The city, textures and sound effects are generated in code; people, zombies and some camp props are prepared models (see `CREDITS.md`).

```
python3 -m http.server 8090     # then open http://127.0.0.1:8090/index.html
npm install && npm run build    # repack everything into "Nightfall Protocol.html"
```

## Credits

- Built by [Hilay Trivedi](https://github.com/HILAYTRIVEDI) with Claude.
- People, zombies and hands: [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) (MIT). Some props and surfaces: [Poly Haven](https://polyhaven.com) (CC0). Full list in `CREDITS.md`.
- [Three.js](https://threejs.org) (MIT). Fonts: Cinzel and Oswald (OFL), Special Elite (Apache 2.0). Licence texts are in `vendor/`.
- Character voices are AI-generated with Fish Audio. Please do not reuse the clips in `audio/` commercially.
