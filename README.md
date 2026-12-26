# Holodeck

> **Live Demo:** [aarav-holodeck.vercel.app/?demo](https://aarav-holodeck.vercel.app/?demo) — Live WebGPU demo


Holodeck turns a laptop screen into a window. Move your head and you see around the things behind the glass. Pinch to take hold of them, pull them toward you, or say what you want.

![A robot joint taken apart behind the glass](docs/images/apart.jpg)

The perspective is computed for where your eyes are, in millimetres. Everything on screen is real geometry with real light and shadow. There are no flat pictures turned to look solid.

## Start it

You need [Node](https://nodejs.org) 22.18 or later and a browser with WebGPU (current Chrome or Edge, or Safari 26). There is nothing to install.

```bash
npm start
```

Then open http://localhost:4620.

| Try | Address |
| --- | --- |
| A guided demonstration of every scene | http://localhost:4620/?demo |
| A simulated viewer with a simulated hand, no camera | http://localhost:4620/?sim=hands |
| The real tracker watching a drawn person, no camera | http://localhost:4620/?sim=drawn |

Camera tracking and speech use macOS 26 frameworks. The first use compiles a small helper with the Swift compiler from Xcode's command line tools. On other systems, the pointer, keyboard and typing do everything.

## What you can do

**Robot joint.** An 82-part motor and planetary gearbox. Run it, cut it open, or take it apart in an order worked out from the shapes, so no part passes through another.

**Wind tunnel.** About half a million cells of air, computed live around a wing, a ball, a car or your own model.

**Living room.** Furniture that refuses to overlap, lit by a sun that follows the date and time.

**Targets.** Hanging at different depths, two of them in front of the glass. The quickest way to see whether your calibration is right.

**Your own model.** Open a `.glb`, `.3mf`, `.stl` or `.obj` file, or drop it on the window. It stays on your computer.

| | Pointer and keys | Hands |
| --- | --- | --- |
| Look around | Move the pointer, or use the arrow keys | Move your head |
| Look closer | Scroll | Lean in |
| Take and move | Drag | Pinch and move |
| Pull closer | Scroll while dragging | Pinch and pull |
| Twist | Shift and drag | Pinch and turn your wrist |
| Spread apart | "Taken apart" dial | Pinch with both hands and pull them apart |
| Inspect | Double-click | Say "show me the rotor" |

Press `/` to type, `i` for measurements, `h` to hide the controls, `0` to centre your head, `Esc` to leave.

Things to say: "take it apart", "label the main parts", "cut it open and run it slowly", "tilt the wing to 20 degrees", "put the armchair by the window", "make this feel like a cosy winter evening", "undo".

## Calibrate

Press **Calibrate**. It takes about a minute and needs a bank card and a sheet of paper.

1. The card gives the true size of your pixels.
2. The paper, held between the camera and your nose, gives the camera's focal length.
3. Bringing your eyes level with the camera gives its tilt.

Without it, Holodeck uses typical values. The effect still works, but the scene can drift a little as you lean.

## Where answers come from

A request goes through a fixed grammar first, then hand-written explanations, then a language model. A model never touches the scene directly. It returns operations from a fixed list, each one is checked against the scene, and if any is wrong none are carried out. It gets one chance to correct itself. Replies written by a model say so, with a computed list of what actually changed. Figures on screen that come from a simulation are marked "simulated".

The model is a local one through [Ollama](https://ollama.com) if it is running (`qwen3.5:4b` or whichever is installed). Without one, the grammar still handles the everyday requests.

| Setting | Meaning |
| --- | --- |
| `HOLODECK_AI` | `ollama` (default), `claude` or `off` |
| `HOLODECK_OLLAMA_MODEL` | Which local model to use |
| `PORT` | Default 4620 |

To use Claude instead, which sends your request and a text description of the scene to Anthropic and costs money:

```bash
npm install @anthropic-ai/sdk
export ANTHROPIC_API_KEY=your-key
HOLODECK_AI=claude npm start
```

Set `ANTHROPIC_API_KEY` to enable the optional Claude backend.

## Privacy

The camera and microphone stay off until you press their buttons. Camera frames go only to the helper on your machine, and are neither saved nor sent on. A recording is written to a temporary file for transcription and deleted straight after. The server answers only to this computer and to its own page.

## Limits

- **One viewer.** The picture is right for one pair of eyes. To anyone beside you it looks skewed.
- **No stereo.** Both eyes see the same picture. Closing one eye makes the depth more convincing.
- **Hands have only been tested on drawings.** The tracker reads drawn faces and hands correctly, but it has not yet been tried with a person in front of a camera.
- **Average hands and eyes are assumed.** Set your pupil distance in calibration. If your hand is larger or smaller than average, a pinch lands a little nearer or further than it should.
- **The air is a teaching model.** Speeds are far below a real tunnel's (Reynolds number up to a few thousand). Drag on a ball reads 20 to 40% above published values, and the full cause is not known. Compare shapes with it. Don't design with it.
- **The camera is assumed to be centred above the display**, as on a laptop.

## Develop

```bash
npm test          # 43 tests
npm run check     # type check, using a TypeScript already on the machine
npm run bench     # tracking and gesture accuracy
npm run bake      # rebuild the gearbox and its removal order
```

[How it works](docs/ARCHITECTURE.md), [what it builds on](docs/RESEARCH.md), [measurements](docs/BENCHMARKS.md), [demonstration script](docs/DEMO.md).

MIT licence. All models and geometry here are original and made by the code in this repository. The project is not related to [allenai/Holodeck](https://github.com/allenai/Holodeck), which generates 3D environments from language, or to Star Trek.

---

Author: [Aarav Shah](https://github.com/aarav-shah2010) (`aarav-shah2010`)
