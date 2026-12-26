# Measurements

Apple M5, 16 GB, macOS 26, Chrome's engine, 25 December 2026. Everything here was measured with synthetic viewers. No camera or microphone was switched on.

## Drawing

Frames run back to back, each waited for, at 2560 by 1444.

| Scene | Frames a second | Median | 95th percentile | Triangles |
| --- | --- | --- | --- | --- |
| Robot joint | 78 | 12.7 ms | 13.7 ms | 79,744 |
| Wind tunnel, 4 air steps a frame | 81 | 12.2 ms | 12.9 ms | 18,244 |
| Living room | 90 | 11.1 ms | 11.7 ms | 92,468 |
| Targets | 109 | 9.1 ms | 9.8 ms | 20,856 |

The first frame appears about 0.7 s after opening the page. To repeat it, run `await holodeck.pump(3)` in the browser console.

## Tracking

The real tracker reading a video of a drawn person (`?sim=drawn`) while drawing at 60 frames a second:

| | |
| --- | --- |
| Readings a second | 29, from a 30 a second video |
| Delay, frame handed over to position known | about 31 ms |
| Delay including an assumed 30 ms inside the camera | 61 ms median, 67 ms at the 95th percentile |
| Helper round trip, face and hand | 23 ms median, 27 ms at the 95th percentile |
| Pinches | Two full cycles watched, each with one grab and one release |

The drawn face was lost once for about a second in 17 seconds. The view held and recovered.

## Accuracy

`npm run bench`. A viewer moving in front of a 30 Hz camera, 55 ms behind, 0.45 px of noise. Millimetres, smaller is better.

| Method | Error at rest | Shake at rest | Error while moving | Error leaning |
| --- | --- | --- | --- | --- |
| Latest reading | 1.37 | 1.17 | 12.63 | 11.70 |
| One Euro filter | 1.04 | 0.40 | 13.67 | 11.87 |
| Holodeck | 1.20 | 0.27 | 8.04 | 12.26 |

Holodeck shakes least and lags least sideways. It is slightly worse than the others for leaning in and out.

Pinches: 300 trials at each of two noise levels with 4% of frames lost. All correct, no false grabs, 119 ms to register. Pinch position is off by 1.8% of its distance in the median case and 7% at worst, at 25 cm.

## Voice and language

Speech made by the system voice and played through the recorder: both sentences understood, and the scene changed 0.1 and 0.5 s after release. Requests the grammar knows take a few milliseconds. Requests that need the local model take 2 to 16 s, longest when changing scene.

## Air

Drag on a ball, compared with the Schiller-Naumann formula:

| Reynolds number | Ball width | Simulated | Published | Difference |
| --- | --- | --- | --- | --- |
| 100 | 18.8 cells | 1.38 | 1.09 | +26% |
| 100 | 11.3 cells | 1.36 | 1.09 | +25% |
| 300 | 18.8 cells | 0.94 | 0.68 | +37% |
| 300 | 11.3 cells | 0.96 | 0.68 | +41% |

A smaller ball does not help, so the narrow tunnel is not the simple explanation. Switching off the eddy viscosity removes 5 to 8 points. Halving the speed changes nothing. The stepped surface and the fixed-speed side walls are the remaining suspects.
