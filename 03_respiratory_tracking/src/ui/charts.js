/**
 * Canvas 2D Charts for Respiratory Waveform (Raw vs Cleaned + Peaks) and FFT Spectrum.
 */

export function drawSignalChart(canvas, data, showRaw = true) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Grid lines
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const y = (h / 4) * i;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  // Zero line
  ctx.strokeStyle = '#334155';
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  const { cleaned, raw, peakIndices } = data;
  if (!cleaned || cleaned.length < 2) {
    ctx.fillStyle = '#64748b';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Menunggu sinyal napas...', w / 2, h / 2 + 4);
    return;
  }

  // Compute robust Y scale from cleaned signal (and raw if visible)
  let maxAbs = 1e-4;
  for (let i = 0; i < cleaned.length; i++) {
    const a = Math.abs(cleaned[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (showRaw && raw && raw.length === cleaned.length) {
    let rawMax = 1e-4;
    for (let i = 0; i < raw.length; i++) {
      const a = Math.abs(raw[i]);
      if (a > rawMax) rawMax = a;
    }
    maxAbs = Math.max(maxAbs, rawMax * 0.85);
  }

  const padY = 18;
  const scaleY = (h / 2 - padY) / maxAbs;
  const n = cleaned.length;

  // Draw Raw signal (orange dashed)
  if (showRaw && raw && raw.length === n) {
    ctx.save();
    ctx.strokeStyle = 'rgba(251, 146, 60, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * w;
      const y = h / 2 - raw[i] * scaleY;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Draw Cleaned signal (cyan solid)
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * w;
    const y = h / 2 - cleaned[i] * scaleY;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Draw detected breath peaks
  if (peakIndices && peakIndices.length > 0) {
    ctx.fillStyle = '#f59e0b';
    for (const idx of peakIndices) {
      if (idx < 0 || idx >= n) continue;
      const x = (idx / (n - 1)) * w;
      const y = h / 2 - cleaned[idx] * scaleY;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function drawFFTChart(canvas, spectrum, peakBpm) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!spectrum || spectrum.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Spektrum muncul setelah >= 12 detik', w / 2, h / 2 + 4);
    return;
  }

  let maxMag = 1e-6;
  for (const s of spectrum) {
    if (s.mag > maxMag) maxMag = s.mag;
  }

  const padX = 10;
  const padTop = 14;
  const padBottom = 20;
  const plotW = w - 2 * padX;
  const plotH = h - padTop - padBottom;

  // Fill area under spectrum
  ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  for (let i = 0; i < spectrum.length; i++) {
    const x = padX + (i / (spectrum.length - 1)) * plotW;
    const y = padTop + plotH - (spectrum[i].mag / maxMag) * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.lineTo(padX + plotW, padTop + plotH);
  ctx.lineTo(padX, padTop + plotH);
  ctx.closePath();
  ctx.fill();

  // X-axis BPM labels
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'center';
  const minBpm = spectrum[0].bpm;
  const maxBpm = spectrum[spectrum.length - 1].bpm;
  for (const tick of [10, 15, 20, 25, 30, 35, 40]) {
    if (tick < minBpm || tick > maxBpm) continue;
    const x = padX + ((tick - minBpm) / (maxBpm - minBpm)) * plotW;
    ctx.fillText(`${tick}`, x, h - 5);
  }

  if (peakBpm !== null && peakBpm >= minBpm && peakBpm <= maxBpm) {
    const px = padX + ((peakBpm - minBpm) / (maxBpm - minBpm)) * plotW;
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(px, padTop);
    ctx.lineTo(px, padTop + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

