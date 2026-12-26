# How it works

```
camera ─ frame ─ helper (Vision) ─ landmarks ─ pose ─ Kalman tracker ─ eye position ─┐
                                              └ hand pose ─ gestures ─ hold and move ─┤
pointer, keys ────────────────────────────────────────────────────────────────────────┤
                                                                                      ├─ scene ─ renderer
microphone ─ helper (Speech) ─ text ─┐                                                │
typing ──────────────────────────────┴ grammar, topics, model ─ validate ─ operations ┘
```

There are no runtime dependencies. Node removes the types from the TypeScript as it serves it, so there is no build.

## The window

World space is measured in physical millimetres. The origin is the middle of the picture on the glass, x to the viewer's right, y up, z out toward the viewer. The screen's edges and the eye define the viewing frustum, which is lopsided whenever the eye is off centre ([src/core/projection.ts](../src/core/projection.ts)). Points on the glass never move, points behind move with your head, and points in front move against it. Tests check this to a fiftieth of a millimetre and compare it with the general form for a screen at any angle.

The page finds where its window sits on the display, so the picture stays correct if you move or resize the window.

## Eyes

Vision returns the eyes and mouth. Distance from eye spacing alone reads every turn of the head as leaning back, so scale comes from the triangle of both eyes and the mouth, which fixes it for any rotation. Landmarks are first turned to the middle of an imaginary camera, because the weak-perspective formula drifts at the edges.

A Kalman filter follows position and speed, and predicts to the moment the frame will be seen. When a new reading corrects the prediction, the difference is blended in rather than jumped to ([src/core/filter.ts](../src/core/filter.ts)). If your face is lost, the view holds for a moment and then eases back to the pointer.

## Hands

The palm's three corners give distance and slant together, as for the face. A pinch closes at 28 mm between fingertip centres and opens at 42 mm, and either must last 50 ms. The ray from your eye through the pinch decides what you take, so you take what your fingers cover. Hands are followed by position, because the tracker's left and right can swap.

## Taking things apart

The planner ([src/geometry/planner.ts](../src/geometry/planner.ts)) removes parts one step at a time along directions that are free, then every step is checked against the full meshes. The exploded view replays those steps, so its lines are paths that work. Models with more than 160 parts, or with no free order, spread from the centre instead, and the app says so.

## Light

WebGPU, forward shading with 4x multisampling. Soft shadows widen with distance. Bounced light comes from a reflective shadow map gathered into a grid of spherical harmonics. Reflections use the room's walls and panels. Ambient occlusion, bloom and a neutral tone curve finish the frame. Sharpness drops before smoothness does.

## Air

A lattice Boltzmann solver (D3Q19, regularised collisions, Smagorinsky eddy viscosity) with half-way bounce-back at surfaces. Load on the model is the momentum the air exchanges with it. The smoke lines are streaklines: each is a chain of particles released from one point.

## Language

[src/ask/ops.ts](../src/ask/ops.ts) lists every operation. The grammar only accepts sentences it understands completely, so "take it apart and sing" is passed on rather than half done. A model's answer must match a schema with one shape per operation. [validate.ts](../src/ask/validate.ts) then resolves names to parts, checks ranges, and refuses the whole answer if one operation is wrong. Every change can be undone.
