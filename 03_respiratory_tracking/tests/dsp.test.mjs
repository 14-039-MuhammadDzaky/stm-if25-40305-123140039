import assert from 'node:assert/strict';
import { RespiratorySignalProcessor } from '../src/dsp/signalProcessor.js';
import { ClassicalOpticalFlowTracker } from '../src/cv/opticalFlow.js';

function testSyntheticBreathing(targetBpm, label) {
  const dsp = new RespiratorySignalProcessor(20, 30, 12);
  const freqHz = targetBpm / 60;
  // Simulate 25 seconds at irregular ~28 fps with posture drift + 2.5Hz tremor noise
  let t = 0;
  for (let i = 0; i < 700; i++) {
    t += 0.032 + (i % 3) * 0.004; // jittered dt
    const breath = 0.02 * Math.sin(2 * Math.PI * freqHz * t);
    const drift = 0.003 * t; // slow posture lean
    const noise = 0.004 * Math.sin(2 * Math.PI * 2.5 * t); // high-freq jitter
    dsp.push(t, breath + drift + noise);
  }
  const res = dsp.process();
  assert.equal(res.ready, true, `${label}: processor should be ready`);
  assert.ok(res.bpmFFT !== null, `${label}: FFT BPM should not be null`);
  assert.ok(res.bpmPeaks !== null, `${label}: Peaks BPM should not be null`);
  assert.ok(
    Math.abs(res.bpmFFT - targetBpm) < 0.8,
    `${label}: FFT BPM ${res.bpmFFT.toFixed(2)} expected near ${targetBpm}`
  );
  assert.ok(
    Math.abs(res.bpmPeaks - targetBpm) < 1.2,
    `${label}: Peaks BPM ${res.bpmPeaks.toFixed(2)} expected near ${targetBpm}`
  );
  console.log(
    `[PASS] ${label}: target=${targetBpm} BPM | FFT=${res.bpmFFT.toFixed(2)} BPM | Peaks=${res.bpmPeaks.toFixed(2)} BPM | Conf=${(res.confidence * 100).toFixed(0)}%`
  );
}

function testOpticalFlowSyntheticShift() {
  const w = 320;
  const h = 240;
  const tracker = new ClassicalOpticalFlowTracker(w, h);
  tracker.useCLAHE = false;

  const makeFrame = (yOffset) => {
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Textured checkerboard/sine pattern inside ROI regions
        const val =
          128 +
          60 * Math.sin((x * 0.35)) * Math.cos(((y - yOffset) * 0.35));
        const idx = (y * w + x) * 4;
        rgba[idx] = val;
        rgba[idx + 1] = val;
        rgba[idx + 2] = val;
        rgba[idx + 3] = 255;
      }
    }
    return rgba;
  };

  // Shift texture upward by 1px per frame for 5 frames
  let res;
  for (let f = 0; f < 6; f++) {
    res = tracker.processFrame(makeFrame(-f * 1.0));
  }
  assert.ok(res.activePoints > 10, `Expected >10 tracked Shi-Tomasi points, got ${res.activePoints}`);
  assert.ok(res.rawY > 0.01, `Expected positive cumulativeY for upward motion, got ${res.rawY}`);
  console.log(
    `[PASS] Optical Flow synthetic upward shift: activePoints=${res.activePoints}, cumulativeY=${res.rawY.toFixed(4)}`
  );
}

testSyntheticBreathing(15, 'Normal Breathing (15 BPM)');
testSyntheticBreathing(9, 'Slow Breathing (9 BPM)');
testSyntheticBreathing(30, 'Fast Breathing (30 BPM)');
testOpticalFlowSyntheticShift();

