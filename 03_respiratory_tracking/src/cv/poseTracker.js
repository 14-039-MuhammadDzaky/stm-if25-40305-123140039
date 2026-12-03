/**
 * Pose Landmark Tracker (Metode B):
 * Uses MediaPipe PoseLandmarker (landmarks 11 = Left Shoulder, 12 = Right Shoulder)
 * with shoulder-width normalization so signal amplitude is scale-invariant.
 */

import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';

export class MediaPipePoseTracker {
  constructor() {
    this.landmarker = null;
    this.isReady = false;
    this.isLoading = false;
    this.normalizeByWidth = true;
    this.smoothedWidth = null;
    this.lastTimestampMs = -1;
  }

  async init() {
    if (this.isReady || this.isLoading) return;
    this.isLoading = true;
    try {
      const vision = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
      );
      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
          delegate: 'GPU'
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5
      });
      this.isReady = true;
    } catch (err) {
      // Fallback to CPU delegate if GPU WebGL fails
      const vision = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
      );
      this.landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
          delegate: 'CPU'
        },
        runningMode: 'VIDEO',
        numPoses: 1
      });
      this.isReady = true;
    } finally {
      this.isLoading = false;
    }
  }

  reset() {
    this.smoothedWidth = null;
    this.lastTimestampMs = -1;
  }

  processVideoFrame(videoEl, timestampMs) {
    if (!this.isReady || !this.landmarker) return null;
    if (timestampMs <= this.lastTimestampMs) {
      timestampMs = this.lastTimestampMs + 1;
    }
    this.lastTimestampMs = timestampMs;

    const result = this.landmarker.detectForVideo(videoEl, timestampMs);
    if (!result.landmarks || result.landmarks.length === 0) {
      return { detected: false, rawY: null, left: null, right: null };
    }

    const lm = result.landmarks[0];
    const leftShoulder = lm[11];
    const rightShoulder = lm[12];

    if (!leftShoulder || !rightShoulder) {
      return { detected: false, rawY: null, left: null, right: null };
    }

    const visOk =
      (leftShoulder.visibility ?? 1) > 0.45 && (rightShoulder.visibility ?? 1) > 0.45;
    if (!visOk) {
      return {
        detected: false,
        rawY: null,
        left: leftShoulder,
        right: rightShoulder
      };
    }

    const avgY = 0.5 * (leftShoulder.y + rightShoulder.y);
    const dx = leftShoulder.x - rightShoulder.x;
    const dy = leftShoulder.y - rightShoulder.y;
    const shoulderWidth = Math.max(0.05, Math.hypot(dx, dy));

    if (this.smoothedWidth === null) {
      this.smoothedWidth = shoulderWidth;
    } else {
      this.smoothedWidth = 0.95 * this.smoothedWidth + 0.05 * shoulderWidth;
    }

    // Negate y so upward shoulder rise (inhale) is positive
    const rawY = this.normalizeByWidth ? -avgY / this.smoothedWidth : -avgY;

    return {
      detected: true,
      rawY,
      left: leftShoulder,
      right: rightShoulder,
      shoulderWidth: this.smoothedWidth
    };
  }
}

