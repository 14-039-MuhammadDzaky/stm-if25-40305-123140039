/**
 * Digital Signal Processing (DSP) Pipeline for Respiratory Rate Estimation:
 * 1. Uniform Resampling (20 Hz)
 * 2. Detrending (Linear + Moving Baseline Removal)
 * 3. Zero-phase Band-Pass Filter (0.1 Hz - 0.7 Hz, 6 - 42 BPM)
 * 4. Moving Average Smoothing
 * 5. Dual BPM Estimation: Adaptive Peak Detection & Zero-Padded Hann FFT
 */

export function resampleUniform(samples, fs = 20, maxWindowSec = 30) {
  if (!samples || samples.length < 2) {
    return { t: new Float64Array(0), y: new Float64Array(0), duration: 0 };
  }

  const tEnd = samples[samples.length - 1].t;
  const tStartAvailable = samples[0].t;
  const duration = Math.min(maxWindowSec, tEnd - tStartAvailable);
  if (duration <= 0) {
    return { t: new Float64Array(0), y: new Float64Array(0), duration: 0 };
  }

  const tStart = tEnd - duration;
  const dt = 1 / fs;
  const n = Math.floor(duration * fs) + 1;
  const tOut = new Float64Array(n);
  const yOut = new Float64Array(n);

  let idx = 0;
  for (let i = 0; i < n; i++) {
    const tTarget = tStart + i * dt;
    tOut[i] = tTarget;
    while (idx < samples.length - 2 && samples[idx + 1].t < tTarget) {
      idx++;
    }
    const s0 = samples[idx];
    const s1 = samples[idx + 1];
    const span = s1.t - s0.t;
    const alpha = span > 1e-6 ? Math.max(0, Math.min(1, (tTarget - s0.t) / span)) : 0;
    yOut[i] = s0.y + alpha * (s1.y - s0.y);
  }

  return { t: tOut, y: yOut, duration };
}

export function linearDetrend(x) {
  const n = x.length;
  if (n < 2) return new Float64Array(x);
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += x[i];
    sumXY += i * x[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  const slope = Math.abs(denom) > 1e-12 ? (n * sumXY - sumX * sumY) / denom : 0;
  const intercept = (sumY - slope * sumX) / n;

  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = x[i] - (slope * i + intercept);
  }
  return out;
}

export function movingAverage(x, windowSize = 5) {
  const n = x.length;
  if (n === 0 || windowSize <= 1) return new Float64Array(x);
  const half = Math.floor(windowSize / 2);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let count = 0;
    for (let k = -half; k <= half; k++) {
      const idx = Math.max(0, Math.min(n - 1, i + k));
      sum += x[idx];
      count++;
    }
    out[i] = sum / count;
  }
  return out;
}

export function detrendSignal(x, fs = 20) {
  const lin = linearDetrend(x);
  // Subtract slow baseline (4.5s centered moving average) to remove posture drift
  const baselineWin = Math.max(3, Math.round(4.5 * fs) | 1);
  const baseline = movingAverage(lin, baselineWin);
  const out = new Float64Array(lin.length);
  for (let i = 0; i < lin.length; i++) {
    out[i] = lin[i] - baseline[i];
  }
  return out;
}

function biquadCoeffs(type, fs, fc, Q = Math.SQRT1_2) {
  const w0 = (2 * Math.PI * fc) / fs;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * Q);

  let b0, b1, b2, a0, a1, a2;
  if (type === 'lowpass') {
    b0 = (1 - cosW0) / 2;
    b1 = 1 - cosW0;
    b2 = (1 - cosW0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  } else {
    // highpass
    b0 = (1 + cosW0) / 2;
    b1 = -(1 + cosW0);
    b2 = (1 + cosW0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  }
  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0
  };
}

function applyBiquad(x, c) {
  const n = x.length;
  const y = new Float64Array(n);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < n; i++) {
    const x0 = x[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    y[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return y;
}

function filtfiltBiquad(x, coeffs) {
  if (x.length < 6) return new Float64Array(x);
  // Pad edges by reflection to minimize boundary transients
  const pad = Math.min(x.length - 1, 30);
  const padded = new Float64Array(x.length + 2 * pad);
  for (let i = 0; i < pad; i++) {
    padded[i] = 2 * x[0] - x[pad - i];
  }
  for (let i = 0; i < x.length; i++) {
    padded[pad + i] = x[i];
  }
  for (let i = 0; i < pad; i++) {
    padded[pad + x.length + i] = 2 * x[x.length - 1] - x[x.length - 2 - i];
  }

  const fwd = applyBiquad(padded, coeffs);
  fwd.reverse();
  const bwd = applyBiquad(fwd, coeffs);
  bwd.reverse();

  return bwd.slice(pad, pad + x.length);
}

export function bandpassFilter(x, fs = 20, lowHz = 0.1, highHz = 0.7) {
  const hp = biquadCoeffs('highpass', fs, lowHz);
  const lp = biquadCoeffs('lowpass', fs, highHz);
  const afterHp = filtfiltBiquad(x, hp);
  return filtfiltBiquad(afterHp, lp);
}

/**
 * In-place radix-2 Cooley-Tukey FFT.
 */
function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

export function estimateBPM_FFT(signal, fs = 20, minHz = 0.1, maxHz = 0.7) {
  const n = signal.length;
  if (n < fs * 8) return { bpm: null, confidence: 0, spectrum: [] };

  // Check if signal has meaningful variance
  let mean = 0;
  for (let i = 0; i < n; i++) mean += signal[i];
  mean /= n;
  let variance = 0;
  for (let i = 0; i < n; i++) {
    const d = signal[i] - mean;
    variance += d * d;
  }
  variance /= n;
  if (Math.sqrt(variance) < 1e-6) {
    return { bpm: null, confidence: 0, spectrum: [] };
  }

  const nFft = 2048;
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);

  for (let i = 0; i < n; i++) {
    const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    re[i] = (signal[i] - mean) * hann;
  }

  fftRadix2(re, im);

  const binMin = Math.max(1, Math.floor((minHz * nFft) / fs));
  const binMax = Math.min(nFft / 2 - 1, Math.ceil((maxHz * nFft) / fs));

  let peakBin = binMin;
  let peakMag = -1;
  let totalPower = 0;
  const spectrum = [];

  for (let k = binMin; k <= binMax; k++) {
    const mag = Math.hypot(re[k], im[k]);
    const power = mag * mag;
    totalPower += power;
    const freq = (k * fs) / nFft;
    spectrum.push({ freq, bpm: freq * 60, mag });
    if (mag > peakMag) {
      peakMag = mag;
      peakBin = k;
    }
  }

  if (peakMag <= 0 || totalPower <= 0) {
    return { bpm: null, confidence: 0, spectrum };
  }

  // Parabolic interpolation for sub-bin accuracy
  let delta = 0;
  if (peakBin > binMin && peakBin < binMax) {
    const mL = Math.hypot(re[peakBin - 1], im[peakBin - 1]);
    const mC = peakMag;
    const mR = Math.hypot(re[peakBin + 1], im[peakBin + 1]);
    const denom = mL - 2 * mC + mR;
    if (Math.abs(denom) > 1e-12) {
      delta = 0.5 * ((mL - mR) / denom);
    }
  }

  const peakFreq = ((peakBin + delta) * fs) / nFft;
  const bpm = peakFreq * 60;

  // Spectral concentration around peak (±0.05 Hz)
  const bandBins = Math.max(1, Math.round((0.05 * nFft) / fs));
  let peakBandPower = 0;
  for (let k = Math.max(binMin, peakBin - bandBins); k <= Math.min(binMax, peakBin + bandBins); k++) {
    const mag = Math.hypot(re[k], im[k]);
    peakBandPower += mag * mag;
  }
  const confidence = Math.min(1, peakBandPower / totalPower);

  return { bpm, confidence, spectrum, peakFreq };
}

export function estimateBPM_Peaks(signal, fs = 20, minPeriodSec = 1.4) {
  const n = signal.length;
  if (n < fs * 8) return { bpm: null, peakIndices: [], count: 0 };

  let mean = 0;
  for (let i = 0; i < n; i++) mean += signal[i];
  mean /= n;

  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const d = signal[i] - mean;
    varSum += d * d;
  }
  const std = Math.sqrt(varSum / n);
  if (std < 1e-6) return { bpm: null, peakIndices: [], count: 0 };

  const threshold = mean + 0.25 * std;
  const minDist = Math.round(minPeriodSec * fs);

  const rawPeaks = [];
  for (let i = 1; i < n - 1; i++) {
    if (signal[i] > threshold && signal[i] > signal[i - 1] && signal[i] >= signal[i + 1]) {
      rawPeaks.push(i);
    }
  }

  // Non-maximum suppression within minDist
  const peaks = [];
  for (const idx of rawPeaks) {
    if (peaks.length === 0) {
      peaks.push(idx);
    } else {
      const prevIdx = peaks[peaks.length - 1];
      if (idx - prevIdx < minDist) {
        if (signal[idx] > signal[prevIdx]) {
          peaks[peaks.length - 1] = idx;
        }
      } else {
        peaks.push(idx);
      }
    }
  }

  if (peaks.length < 2) {
    return { bpm: null, peakIndices: peaks, count: peaks.length };
  }

  const ibis = [];
  for (let i = 1; i < peaks.length; i++) {
    const ibiSec = (peaks[i] - peaks[i - 1]) / fs;
    if (ibiSec >= minPeriodSec && ibiSec <= 10.0) {
      ibis.push(ibiSec);
    }
  }

  if (ibis.length === 0) {
    return { bpm: null, peakIndices: peaks, count: peaks.length };
  }

  ibis.sort((a, b) => a - b);
  const mid = Math.floor(ibis.length / 2);
  const medianIbi = ibis.length % 2 === 0 ? (ibis[mid - 1] + ibis[mid]) / 2 : ibis[mid];

  return {
    bpm: 60 / medianIbi,
    peakIndices: peaks,
    count: peaks.length
  };
}

export class RespiratorySignalProcessor {
  constructor(fs = 20, windowSec = 30, minReadySec = 12) {
    this.fs = fs;
    this.windowSec = windowSec;
    this.minReadySec = minReadySec;
    this.samples = [];
    this.options = {
      detrend: true,
      bandpass: true,
      smooth: true,
      estimator: 'fft' // 'fft' | 'peaks' | 'hybrid'
    };
  }

  reset() {
    this.samples = [];
  }

  push(tSec, rawY) {
    if (rawY === null || Number.isNaN(rawY) || !Number.isFinite(rawY)) return;
    this.samples.push({ t: tSec, y: rawY });
    // Keep last windowSec + 5s for filter margin
    const cutoff = tSec - (this.windowSec + 5);
    while (this.samples.length > 0 && this.samples[0].t < cutoff) {
      this.samples.shift();
    }
  }

  process() {
    const { t, y: resampled, duration } = resampleUniform(this.samples, this.fs, this.windowSec);
    if (resampled.length === 0) {
      return {
        ready: false,
        duration: 0,
        minReadySec: this.minReadySec,
        t: [],
        raw: [],
        cleaned: [],
        bpm: null,
        bpmFFT: null,
        bpmPeaks: null,
        confidence: 0,
        peakIndices: [],
        spectrum: []
      };
    }

    // Raw centered for visual comparison (subtract initial/mean only so it fits chart)
    const rawCentered = linearDetrend(resampled);

    let cleaned = new Float64Array(resampled);
    if (this.options.detrend) {
      cleaned = detrendSignal(cleaned, this.fs);
    } else {
      // At least center mean if detrend is off
      let m = 0;
      for (let i = 0; i < cleaned.length; i++) m += cleaned[i];
      m /= cleaned.length;
      for (let i = 0; i < cleaned.length; i++) cleaned[i] -= m;
    }

    if (this.options.bandpass) {
      cleaned = bandpassFilter(cleaned, this.fs, 0.1, 0.7);
    }

    if (this.options.smooth) {
      cleaned = movingAverage(cleaned, 5);
    }

    const ready = duration >= this.minReadySec;
    if (!ready) {
      return {
        ready: false,
        duration,
        minReadySec: this.minReadySec,
        t,
        raw: rawCentered,
        cleaned,
        bpm: null,
        bpmFFT: null,
        bpmPeaks: null,
        confidence: 0,
        peakIndices: [],
        spectrum: []
      };
    }

    const fftRes = estimateBPM_FFT(cleaned, this.fs);
    const peakRes = estimateBPM_Peaks(cleaned, this.fs);

    let bpm = null;
    if (this.options.estimator === 'fft') {
      bpm = fftRes.bpm;
    } else if (this.options.estimator === 'peaks') {
      bpm = peakRes.bpm;
    } else {
      // Hybrid: weighted average if both exist
      if (fftRes.bpm !== null && peakRes.bpm !== null) {
        bpm = 0.6 * fftRes.bpm + 0.4 * peakRes.bpm;
      } else {
        bpm = fftRes.bpm ?? peakRes.bpm;
      }
    }

    return {
      ready: true,
      duration,
      minReadySec: this.minReadySec,
      t,
      raw: rawCentered,
      cleaned,
      bpm,
      bpmFFT: fftRes.bpm,
      bpmPeaks: peakRes.bpm,
      confidence: fftRes.confidence,
      peakIndices: peakRes.peakIndices,
      spectrum: fftRes.spectrum
    };
  }
}

