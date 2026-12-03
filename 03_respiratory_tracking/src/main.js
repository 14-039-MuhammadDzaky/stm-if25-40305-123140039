import { ClassicalOpticalFlowTracker } from './cv/opticalFlow.js';
import { MediaPipePoseTracker } from './cv/poseTracker.js';
import { RespiratorySignalProcessor } from './dsp/signalProcessor.js';
import { drawSignalChart, drawFFTChart } from './ui/charts.js';

const videoEl = document.getElementById('webcamVideo');
const overlayCanvas = document.getElementById('overlayCanvas');
const overlayCtx = overlayCanvas.getContext('2d');
const guideOverlay = document.getElementById('guideOverlay');

const btnMethodA = document.getElementById('btnMethodA');
const btnMethodB = document.getElementById('btnMethodB');
const btnToggleCam = document.getElementById('btnToggleCam');
const btnResetSession = document.getElementById('btnResetSession');
const btnResetROI = document.getElementById('btnResetROI');

const roiControls = document.getElementById('roiControls');
const poseControls = document.getElementById('poseControls');
const poseStatusText = document.getElementById('poseStatusText');
const methodHint = document.getElementById('methodHint');

const chkCLAHE = document.getElementById('chkCLAHE');
const chkNormWidth = document.getElementById('chkNormWidth');
const chkShowRaw = document.getElementById('chkShowRaw');
const chkDetrend = document.getElementById('chkDetrend');
const chkBandpass = document.getElementById('chkBandpass');
const chkSmooth = document.getElementById('chkSmooth');
const selEstimator = document.getElementById('selEstimator');

const bpmValueEl = document.getElementById('bpmValue');
const statusBadgeEl = document.getElementById('statusBadge');
const metricFFTEl = document.getElementById('metricFFT');
const metricPeaksEl = document.getElementById('metricPeaks');
const metricConfEl = document.getElementById('metricConf');
const metricFpsEl = document.getElementById('metricFps');

const signalChart = document.getElementById('signalChart');
const fftChart = document.getElementById('fftChart');

const btnTimer60 = document.getElementById('btnTimer60');
const btnExportCSV = document.getElementById('btnExportCSV');
const btnSavePNG = document.getElementById('btnSavePNG');
const timerStatusEl = document.getElementById('timerStatus');

// Offscreen canvas for Classical Optical Flow (320x240)
const flowCanvas = document.createElement('canvas');
flowCanvas.width = 320;
flowCanvas.height = 240;
const flowCtx = flowCanvas.getContext('2d', { willReadFrequently: true });

const flowTracker = new ClassicalOpticalFlowTracker(320, 240);
const poseTracker = new MediaPipePoseTracker();
const dsp = new RespiratorySignalProcessor(20, 30, 12);

let activeMethod = 'classical'; // 'classical' | 'pose'
let stream = null;
let isRunning = false;
let rafId = null;
let startTimeMs = 0;
let lastUiUpdateMs = 0;
let fpsCounter = { frames: 0, lastTime: performance.now(), fps: 0 };
let lastDspResult = null;
let draggingROI = null; // { side: 'left'|'right', offsetX, offsetY }

// 60-second self-test timer state
let testTimer = {
  active: false,
  endTime: 0,
  bpmSamples: [],
  intervalId: null
};

function setMethod(method) {
  if (activeMethod === method) return;
  activeMethod = method;

  btnMethodA.classList.toggle('active', method === 'classical');
  btnMethodB.classList.toggle('active', method === 'pose');
  roiControls.classList.toggle('hidden', method !== 'classical');
  poseControls.classList.toggle('hidden', method !== 'pose');

  methodHint.textContent =
    method === 'classical'
      ? 'Klik & geser kotak ROI hijau/biru pada bahu jika posisi belum pas.'
      : 'MediaPipe Pose otomatis melacak landmark bahu 11 & 12.';

  resetSignalBuffer();

  if (method === 'pose' && !poseTracker.isReady && !poseTracker.isLoading) {
    poseStatusText.textContent = 'Memuat model MediaPipe Pose...';
    poseTracker
      .init()
      .then(() => {
        poseStatusText.textContent = 'Model Pose aktif (Landmark 11 & 12)';
      })
      .catch((err) => {
        poseStatusText.textContent = `Gagal memuat Pose: ${err.message}`;
      });
  }
}

function resetSignalBuffer() {
  dsp.reset();
  flowTracker.reset();
  poseTracker.reset();
  startTimeMs = performance.now();
  lastDspResult = null;
  bpmValueEl.textContent = '--';
  metricFFTEl.textContent = '--';
  metricPeaksEl.textContent = '--';
  metricConfEl.textContent = '--';
  drawSignalChart(signalChart, { cleaned: [], raw: [], peakIndices: [] }, chkShowRaw.checked);
  drawFFTChart(fftChart, [], null);
}

async function startCamera() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' },
      audio: false
    });
    videoEl.srcObject = stream;
    await videoEl.play();

    overlayCanvas.width = videoEl.videoWidth || 640;
    overlayCanvas.height = videoEl.videoHeight || 480;

    isRunning = true;
    guideOverlay.classList.add('hidden');
    btnToggleCam.textContent = 'Hentikan Kamera';
    btnToggleCam.classList.add('stop');

    resetSignalBuffer();

    if (activeMethod === 'pose' && !poseTracker.isReady && !poseTracker.isLoading) {
      poseStatusText.textContent = 'Memuat model MediaPipe Pose...';
      poseTracker.init().then(() => {
        poseStatusText.textContent = 'Model Pose aktif (Landmark 11 & 12)';
      });
    }

    loop();
  } catch (err) {
    alert(`Tidak dapat mengakses kamera: ${err.message}\nPastikan izin kamera diberikan.`);
  }
}

function stopCamera() {
  isRunning = false;
  if (rafId) cancelAnimationFrame(rafId);
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  videoEl.srcObject = null;
  overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  guideOverlay.classList.remove('hidden');
  btnToggleCam.textContent = 'Mulai Kamera';
  btnToggleCam.classList.remove('stop');
  statusBadgeEl.className = 'status-badge status-idle';
  statusBadgeEl.textContent = 'Kamera berhenti';
}

function drawClassicalOverlay(res) {
  const w = overlayCanvas.width;
  const h = overlayCanvas.height;
  overlayCtx.clearRect(0, 0, w, h);

  const colors = { left: '#22c55e', right: '#38bdf8' };
  const labels = { left: 'ROI Kiri', right: 'ROI Kanan' };

  for (const side of ['left', 'right']) {
    const r = res.rois[side];
    const rx = r.x * w;
    const ry = r.y * h;
    const rw = r.w * w;
    const rh = r.h * h;

    overlayCtx.strokeStyle = colors[side];
    overlayCtx.lineWidth = 2;
    overlayCtx.strokeRect(rx, ry, rw, rh);

    overlayCtx.fillStyle = colors[side];
    overlayCtx.font = 'bold 12px sans-serif';
    overlayCtx.fillText(labels[side], rx + 4, ry - 5);

    const pts = side === 'left' ? res.pointsLeft : res.pointsRight;
    for (const p of pts) {
      const px = (p.x / res.width) * w;
      const py = (p.y / res.height) * h;
      overlayCtx.beginPath();
      overlayCtx.arc(px, py, 3, 0, Math.PI * 2);
      overlayCtx.fill();
    }
  }
}

function drawPoseOverlay(res) {
  const w = overlayCanvas.width;
  const h = overlayCanvas.height;
  overlayCtx.clearRect(0, 0, w, h);

  if (!res || !res.detected) {
    overlayCtx.fillStyle = 'rgba(245, 158, 11, 0.9)';
    overlayCtx.font = 'bold 14px sans-serif';
    overlayCtx.fillText('Bahu belum terdeteksi — posisikan tubuh di depan kamera', 16, 28);
    return;
  }

  // Mirror X because video has scaleX(-1)
  const lx = (1 - res.left.x) * w;
  const ly = res.left.y * h;
  const rx = (1 - res.right.x) * w;
  const ry = res.right.y * h;

  overlayCtx.strokeStyle = '#38bdf8';
  overlayCtx.lineWidth = 3;
  overlayCtx.beginPath();
  overlayCtx.moveTo(lx, ly);
  overlayCtx.lineTo(rx, ry);
  overlayCtx.stroke();

  for (const [x, y, label] of [
    [lx, ly, '11 (Bahu Kiri)'],
    [rx, ry, '12 (Bahu Kanan)']
  ]) {
    overlayCtx.fillStyle = '#22c55e';
    overlayCtx.beginPath();
    overlayCtx.arc(x, y, 6, 0, Math.PI * 2);
    overlayCtx.fill();
    overlayCtx.fillStyle = '#f8fafc';
    overlayCtx.font = 'bold 12px sans-serif';
    overlayCtx.fillText(label, x + 8, y - 6);
  }
}

function updateTelemetryUI(res, activePointsLabel) {
  if (!res) return;

  if (!res.ready) {
    const sec = Math.floor(res.duration);
    bpmValueEl.textContent = '--';
    statusBadgeEl.className = 'status-badge status-warming';
    statusBadgeEl.textContent = `Mengumpulkan data... (${sec}s / ${res.minReadySec}s)`;
  } else if (res.bpm === null) {
    bpmValueEl.textContent = '--';
    statusBadgeEl.className = 'status-badge status-warming';
    statusBadgeEl.textContent = 'Gerakan napas belum terbaca jelas';
  } else {
    bpmValueEl.textContent = res.bpm.toFixed(1);
    statusBadgeEl.className = 'status-badge status-active';
    statusBadgeEl.textContent =
      res.confidence >= 0.45 ? 'Sinyal stabil · Pelacakan aktif' : 'Sinyal lemah · Kurangi gerak badan';

    if (testTimer.active) {
      testTimer.bpmSamples.push(res.bpm);
    }
  }

  metricFFTEl.textContent = res.bpmFFT !== null ? `${res.bpmFFT.toFixed(1)} BPM` : '--';
  metricPeaksEl.textContent = res.bpmPeaks !== null ? `${res.bpmPeaks.toFixed(1)} BPM` : '--';
  metricConfEl.textContent = res.ready ? `${Math.round(res.confidence * 100)}%` : '--';
  metricFpsEl.textContent = `${fpsCounter.fps} FPS · ${activePointsLabel}`;

  drawSignalChart(signalChart, res, chkShowRaw.checked);
  drawFFTChart(fftChart, res.spectrum, res.bpmFFT);
}

function loop() {
  if (!isRunning) return;

  const now = performance.now();
  const tSec = (now - startTimeMs) / 1000;

  fpsCounter.frames++;
  if (now - fpsCounter.lastTime >= 1000) {
    fpsCounter.fps = fpsCounter.frames;
    fpsCounter.frames = 0;
    fpsCounter.lastTime = now;
  }

  let activePointsLabel = '';

  if (videoEl.readyState >= 2) {
    if (activeMethod === 'classical') {
      // Draw mirrored video onto 320x240 flow canvas so ROI coordinates match visual canvas
      flowCtx.save();
      flowCtx.scale(-1, 1);
      flowCtx.drawImage(videoEl, -320, 0, 320, 240);
      flowCtx.restore();

      const imgData = flowCtx.getImageData(0, 0, 320, 240);
      const flowRes = flowTracker.processFrame(imgData.data);
      dsp.push(tSec, flowRes.rawY);
      drawClassicalOverlay(flowRes);
      activePointsLabel = `${flowRes.activePoints} pts`;
    } else {
      if (poseTracker.isReady) {
        const poseRes = poseTracker.processVideoFrame(videoEl, now);
        drawPoseOverlay(poseRes);
        if (poseRes && poseRes.detected) {
          dsp.push(tSec, poseRes.rawY);
          activePointsLabel = '2 landmarks';
        } else {
          activePointsLabel = '0 landmarks';
        }
      } else {
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        overlayCtx.fillStyle = '#38bdf8';
        overlayCtx.font = 'bold 14px sans-serif';
        overlayCtx.fillText('Memuat model MediaPipe Pose...', 16, 28);
        activePointsLabel = 'loading';
      }
    }
  }

  // Update charts & BPM readout at ~10 Hz to keep UI snappy
  if (now - lastUiUpdateMs >= 100) {
    lastUiUpdateMs = now;
    lastDspResult = dsp.process();
    updateTelemetryUI(lastDspResult, activePointsLabel);
  }

  rafId = requestAnimationFrame(loop);
}

// Interactive ROI dragging on overlayCanvas (Metode A)
function getNormalizedPos(evt) {
  const rect = overlayCanvas.getBoundingClientRect();
  return {
    x: (evt.clientX - rect.left) / rect.width,
    y: (evt.clientY - rect.top) / rect.height
  };
}

overlayCanvas.addEventListener('pointerdown', (e) => {
  if (activeMethod !== 'classical') return;
  const pos = getNormalizedPos(e);
  for (const side of ['left', 'right']) {
    const r = flowTracker.rois[side];
    if (pos.x >= r.x && pos.x <= r.x + r.w && pos.y >= r.y && pos.y <= r.y + r.h) {
      draggingROI = { side, offsetX: pos.x - r.x, offsetY: pos.y - r.y };
      overlayCanvas.classList.add('dragging');
      overlayCanvas.setPointerCapture(e.pointerId);
      return;
    }
  }
});

overlayCanvas.addEventListener('pointermove', (e) => {
  if (!draggingROI) return;
  const pos = getNormalizedPos(e);
  const r = flowTracker.rois[draggingROI.side];
  flowTracker.setROI(draggingROI.side, {
    ...r,
    x: pos.x - draggingROI.offsetX,
    y: pos.y - draggingROI.offsetY
  });
});

overlayCanvas.addEventListener('pointerup', () => {
  draggingROI = null;
  overlayCanvas.classList.remove('dragging');
});

// Event Listeners
btnMethodA.addEventListener('click', () => setMethod('classical'));
btnMethodB.addEventListener('click', () => setMethod('pose'));
btnToggleCam.addEventListener('click', () => (isRunning ? stopCamera() : startCamera()));
btnResetSession.addEventListener('click', resetSignalBuffer);
btnResetROI.addEventListener('click', () => flowTracker.resetROIs());

chkCLAHE.addEventListener('change', () => {
  flowTracker.useCLAHE = chkCLAHE.checked;
});

chkNormWidth.addEventListener('change', () => {
  poseTracker.normalizeByWidth = chkNormWidth.checked;
  resetSignalBuffer();
});

const syncDspOptions = () => {
  dsp.options.detrend = chkDetrend.checked;
  dsp.options.bandpass = chkBandpass.checked;
  dsp.options.smooth = chkSmooth.checked;
  dsp.options.estimator = selEstimator.value;
};

chkDetrend.addEventListener('change', syncDspOptions);
chkBandpass.addEventListener('change', syncDspOptions);
chkSmooth.addEventListener('change', syncDspOptions);
selEstimator.addEventListener('change', syncDspOptions);
chkShowRaw.addEventListener('change', () => {
  if (lastDspResult) drawSignalChart(signalChart, lastDspResult, chkShowRaw.checked);
});

// 60-second Self-Test Timer
btnTimer60.addEventListener('click', () => {
  if (testTimer.active) {
    clearInterval(testTimer.intervalId);
    testTimer.active = false;
    btnTimer60.textContent = 'Timer Uji 60s';
    timerStatusEl.classList.add('hidden');
    return;
  }

  testTimer.active = true;
  testTimer.endTime = Date.now() + 60000;
  testTimer.bpmSamples = [];
  btnTimer60.textContent = 'Batalkan Timer';
  timerStatusEl.classList.remove('hidden');

  testTimer.intervalId = setInterval(() => {
    const rem = Math.max(0, Math.ceil((testTimer.endTime - Date.now()) / 1000));
    const avg =
      testTimer.bpmSamples.length > 0
        ? (testTimer.bpmSamples.reduce((a, b) => a + b, 0) / testTimer.bpmSamples.length).toFixed(1)
        : '--';
    if (rem > 0) {
      timerStatusEl.textContent = `Uji 1 menit berjalan: sisa ${rem}s · Rata-rata sementara: ${avg} BPM`;
    } else {
      clearInterval(testTimer.intervalId);
      testTimer.active = false;
      btnTimer60.textContent = 'Timer Uji 60s';
      timerStatusEl.textContent = `Selesai! Rata-rata 60s (${activeMethod === 'classical' ? 'Klasik' : 'Pose'}): ${avg} BPM`;
    }
  }, 500);
});

// Export CSV (No video saved, only numeric signal)
btnExportCSV.addEventListener('click', () => {
  if (!lastDspResult || !lastDspResult.t || lastDspResult.t.length === 0) {
    alert('Belum ada data sinyal untuk diekspor.');
    return;
  }
  const rows = ['time_s,raw_centered,cleaned'];
  for (let i = 0; i < lastDspResult.t.length; i++) {
    rows.push(`${lastDspResult.t[i].toFixed(3)},${lastDspResult.raw[i].toFixed(6)},${lastDspResult.cleaned[i].toFixed(6)}`);
  }
  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `respiratory_${activeMethod}_${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

// Save Waveform PNG
btnSavePNG.addEventListener('click', () => {
  const url = signalChart.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = `signal_${activeMethod}_${Date.now()}.png`;
  a.click();
});

