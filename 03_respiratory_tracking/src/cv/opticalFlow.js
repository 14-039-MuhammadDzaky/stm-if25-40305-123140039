/**
 * Classical Computer Vision Tracker (Metode A):
 * Pre-tracking preprocessing (Grayscale, Gaussian Blur, optional Local Contrast)
 * + Shi-Tomasi Corner Detection + 2-Level Pyramidal Lucas-Kanade Optical Flow.
 */

export function rgbaToGrayscale(rgba, width, height) {
  const gray = new Float32Array(width * height);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    gray[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  }
  return gray;
}

export function gaussianBlur3x3(src, width, height) {
  const dst = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - 1);
    const y2 = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - 1);
      const x2 = Math.min(width - 1, x + 1);
      const val =
        src[y0 * width + x0] + 2 * src[y0 * width + x] + src[y0 * width + x2] +
        2 * src[y * width + x0] + 4 * src[y * width + x] + 2 * src[y * width + x2] +
        src[y2 * width + x0] + 2 * src[y2 * width + x] + src[y2 * width + x2];
      dst[y * width + x] = val * 0.0625;
    }
  }
  return dst;
}

/**
 * Local Contrast Enhancement (CLAHE-inspired clipped histogram equalization)
 * applied to the grayscale frame to improve corner visibility in dim lighting.
 */
export function enhanceContrast(gray, width, height, clipLimit = 2.5) {
  const dst = new Float32Array(gray.length);
  const gridX = 8;
  const gridY = 6;
  const tileW = Math.ceil(width / gridX);
  const tileH = Math.ceil(height / gridY);
  const cdfs = new Array(gridX * gridY);

  for (let ty = 0; ty < gridY; ty++) {
    for (let tx = 0; tx < gridX; tx++) {
      const hist = new Float32Array(256);
      const xStart = tx * tileW;
      const yStart = ty * tileH;
      const xEnd = Math.min(width, xStart + tileW);
      const yEnd = Math.min(height, yStart + tileH);
      let count = 0;

      for (let y = yStart; y < yEnd; y++) {
        for (let x = xStart; x < xEnd; x++) {
          const bin = Math.max(0, Math.min(255, Math.round(gray[y * width + x])));
          hist[bin]++;
          count++;
        }
      }

      if (count === 0) {
        cdfs[ty * gridX + tx] = new Float32Array(256);
        continue;
      }

      // Clip histogram and redistribute excess
      const limit = Math.max(1, (clipLimit * count) / 256);
      let excess = 0;
      for (let b = 0; b < 256; b++) {
        if (hist[b] > limit) {
          excess += hist[b] - limit;
          hist[b] = limit;
        }
      }
      const redist = excess / 256;
      const cdf = new Float32Array(256);
      let running = 0;
      for (let b = 0; b < 256; b++) {
        hist[b] += redist;
        running += hist[b];
        cdf[b] = (running / count) * 255;
      }
      cdfs[ty * gridX + tx] = cdf;
    }
  }

  for (let y = 0; y < height; y++) {
    const ty = Math.min(gridY - 1, Math.floor(y / tileH));
    for (let x = 0; x < width; x++) {
      const tx = Math.min(gridX - 1, Math.floor(x / tileW));
      const bin = Math.max(0, Math.min(255, Math.round(gray[y * width + x])));
      dst[y * width + x] = cdfs[ty * gridX + tx][bin];
    }
  }
  return dst;
}

function downsample2x(src, width, height) {
  const nw = Math.floor(width / 2);
  const nh = Math.floor(height / 2);
  const dst = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const sy = y * 2;
    for (let x = 0; x < nw; x++) {
      const sx = x * 2;
      dst[y * nw + x] =
        0.25 *
        (src[sy * width + sx] +
          src[sy * width + sx + 1] +
          src[(sy + 1) * width + sx] +
          src[(sy + 1) * width + sx + 1]);
    }
  }
  return { data: dst, width: nw, height: nh };
}

function bilinearSample(img, width, height, x, y) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) return 0;
  const fx = x - x0;
  const fy = y - y0;
  const i00 = img[y0 * width + x0];
  const i10 = img[y0 * width + x0 + 1];
  const i01 = img[(y0 + 1) * width + x0];
  const i11 = img[(y0 + 1) * width + x0 + 1];
  return (1 - fy) * ((1 - fx) * i00 + fx * i10) + fy * ((1 - fx) * i01 + fx * i11);
}

/**
 * Detect Shi-Tomasi corners inside a normalized ROI { x, y, w, h } in [0..1].
 */
export function detectShiTomasiInROI(gray, width, height, roi, maxPoints = 20, minDist = 6) {
  const x0 = Math.max(4, Math.floor(roi.x * width));
  const y0 = Math.max(4, Math.floor(roi.y * height));
  const x1 = Math.min(width - 5, Math.floor((roi.x + roi.w) * width));
  const y1 = Math.min(height - 5, Math.floor((roi.y + roi.h) * height));

  if (x1 <= x0 || y1 <= y0) return [];

  const candidates = [];
  const win = 2; // 5x5 structure tensor window

  for (let y = y0; y <= y1; y += 2) {
    for (let x = x0; x <= x1; x += 2) {
      let sxx = 0;
      let syy = 0;
      let sxy = 0;
      for (let dy = -win; dy <= win; dy++) {
        for (let dx = -win; dx <= win; dx++) {
          const px = x + dx;
          const py = y + dy;
          const ix = 0.5 * (gray[py * width + px + 1] - gray[py * width + px - 1]);
          const iy = 0.5 * (gray[(py + 1) * width + px] - gray[(py - 1) * width + px]);
          sxx += ix * ix;
          syy += iy * iy;
          sxy += ix * iy;
        }
      }
      const trace = sxx + syy;
      const det = sxx * syy - sxy * sxy;
      const disc = Math.max(0, trace * trace - 4 * det);
      const lambdaMin = 0.5 * (trace - Math.sqrt(disc));
      if (lambdaMin > 25) {
        candidates.push({ x, y, score: lambdaMin });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const selected = [];
  const minDistSq = minDist * minDist;

  for (const c of candidates) {
    let tooClose = false;
    for (const s of selected) {
      const dx = c.x - s.x;
      const dy = c.y - s.y;
      if (dx * dx + dy * dy < minDistSq) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      selected.push({ x: c.x, y: c.y });
      if (selected.length >= maxPoints) break;
    }
  }

  return selected;
}

function trackLKLevel(prevImg, currImg, width, height, points, initFlows, halfWin = 4, iters = 5) {
  const nextFlows = new Array(points.length);

  for (let p = 0; p < points.length; p++) {
    const pt = points[p];
    const flow = initFlows[p];
    if (!flow.valid) {
      nextFlows[p] = { ux: 0, uy: 0, valid: false };
      continue;
    }

    const px = pt.x;
    const py = pt.y;
    if (px < halfWin + 2 || py < halfWin + 2 || px >= width - halfWin - 2 || py >= height - halfWin - 2) {
      nextFlows[p] = { ux: 0, uy: 0, valid: false };
      continue;
    }

    // Build spatial gradient matrix G over patch in prevImg
    let gxx = 0;
    let gyy = 0;
    let gxy = 0;
    const patchSize = (2 * halfWin + 1) * (2 * halfWin + 1);
    const ixArr = new Float32Array(patchSize);
    const iyArr = new Float32Array(patchSize);
    const prevPatch = new Float32Array(patchSize);

    let idx = 0;
    for (let dy = -halfWin; dy <= halfWin; dy++) {
      for (let dx = -halfWin; dx <= halfWin; dx++) {
        const x = px + dx;
        const y = py + dy;
        const val = bilinearSample(prevImg, width, height, x, y);
        const ix = 0.5 * (bilinearSample(prevImg, width, height, x + 1, y) - bilinearSample(prevImg, width, height, x - 1, y));
        const iy = 0.5 * (bilinearSample(prevImg, width, height, x, y + 1) - bilinearSample(prevImg, width, height, x, y - 1));
        prevPatch[idx] = val;
        ixArr[idx] = ix;
        iyArr[idx] = iy;
        gxx += ix * ix;
        gyy += iy * iy;
        gxy += ix * iy;
        idx++;
      }
    }

    const det = gxx * gyy - gxy * gxy;
    if (det < 1e-2) {
      nextFlows[p] = { ux: 0, uy: 0, valid: false };
      continue;
    }

    let vx = flow.ux;
    let vy = flow.uy;
    let diverged = false;

    for (let it = 0; it < iters; it++) {
      let bx = 0;
      let by = 0;
      idx = 0;
      for (let dy = -halfWin; dy <= halfWin; dy++) {
        for (let dx = -halfWin; dx <= halfWin; dx++) {
          const nx = px + dx + vx;
          const ny = py + dy + vy;
          if (nx < 1 || ny < 1 || nx >= width - 2 || ny >= height - 2) {
            diverged = true;
            break;
          }
          const currVal = bilinearSample(currImg, width, height, nx, ny);
          const itDiff = prevPatch[idx] - currVal;
          bx += itDiff * ixArr[idx];
          by += itDiff * iyArr[idx];
          idx++;
        }
        if (diverged) break;
      }
      if (diverged) break;

      const dux = (gyy * bx - gxy * by) / det;
      const duy = (-gxy * bx + gxx * by) / det;
      vx += dux;
      vy += duy;

      if (dux * dux + duy * duy < 1e-4) break;
      if (Math.abs(vx) > 25 || Math.abs(vy) > 25) {
        diverged = true;
        break;
      }
    }

    nextFlows[p] = diverged ? { ux: 0, uy: 0, valid: false } : { ux: vx, uy: vy, valid: true };
  }

  return nextFlows;
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export class ClassicalOpticalFlowTracker {
  constructor(width = 320, height = 240) {
    this.width = width;
    this.height = height;
    // Normalized ROIs [0..1] aligned with the on-screen posture guide
    this.rois = {
      left: { x: 0.23, y: 0.54, w: 0.14, h: 0.14 },
      right: { x: 0.63, y: 0.54, w: 0.14, h: 0.14 }
    };
    this.useCLAHE = true;
    this.reset();
  }

  reset() {
    this.prevPyr = null;
    this.points = { left: [], right: [] };
    this.cumulativeY = 0;
    this.frameCount = 0;
  }

  setROI(side, roi) {
    this.rois[side] = {
      x: Math.max(0.02, Math.min(0.95 - roi.w, roi.x)),
      y: Math.max(0.02, Math.min(0.95 - roi.h, roi.y)),
      w: roi.w,
      h: roi.h
    };
    // Re-seed points for that side on next frame
    this.points[side] = [];
  }

  resetROIs() {
    this.rois = {
      left: { x: 0.23, y: 0.54, w: 0.14, h: 0.14 },
      right: { x: 0.63, y: 0.54, w: 0.14, h: 0.14 }
    };
    this.points = { left: [], right: [] };
  }

  processFrame(rgba) {
    let gray0 = rgbaToGrayscale(rgba, this.width, this.height);
    gray0 = gaussianBlur3x3(gray0, this.width, this.height);
    if (this.useCLAHE) {
      gray0 = enhanceContrast(gray0, this.width, this.height);
    }
    const level1 = downsample2x(gray0, this.width, this.height);
    const currPyr = {
      l0: { data: gray0, width: this.width, height: this.height },
      l1: level1
    };

    if (!this.prevPyr) {
      this.prevPyr = currPyr;
      this.points.left = detectShiTomasiInROI(gray0, this.width, this.height, this.rois.left);
      this.points.right = detectShiTomasiInROI(gray0, this.width, this.height, this.rois.right);
      return {
        rawY: this.cumulativeY,
        pointsLeft: this.points.left,
        pointsRight: this.points.right,
        rois: this.rois,
        activePoints: this.points.left.length + this.points.right.length,
        width: this.width,
        height: this.height
      };
    }

    const dys = [];
    for (const side of ['left', 'right']) {
      if (this.points[side].length < 6) {
        this.points[side] = detectShiTomasiInROI(
          this.prevPyr.l0.data,
          this.width,
          this.height,
          this.rois[side]
        );
      }

      const pts = this.points[side];
      if (pts.length === 0) continue;

      // Level 1 (coarse)
      const ptsL1 = pts.map((p) => ({ x: p.x * 0.5, y: p.y * 0.5 }));
      const initL1 = ptsL1.map(() => ({ ux: 0, uy: 0, valid: true }));
      const flowsL1 = trackLKLevel(
        this.prevPyr.l1.data,
        currPyr.l1.data,
        currPyr.l1.width,
        currPyr.l1.height,
        ptsL1,
        initL1,
        3,
        4
      );

      // Level 0 (fine)
      const initL0 = flowsL1.map((f) => ({ ux: f.ux * 2, uy: f.uy * 2, valid: f.valid }));
      const flowsL0 = trackLKLevel(
        this.prevPyr.l0.data,
        currPyr.l0.data,
        this.width,
        this.height,
        pts,
        initL0,
        4,
        5
      );

      const nextPts = [];
      const sideDys = [];
      const roi = this.rois[side];
      const rx0 = roi.x * this.width;
      const ry0 = roi.y * this.height;
      const rx1 = (roi.x + roi.w) * this.width;
      const ry1 = (roi.y + roi.h) * this.height;

      for (let i = 0; i < pts.length; i++) {
        const f = flowsL0[i];
        if (!f.valid) continue;
        const nx = pts[i].x + f.ux;
        const ny = pts[i].y + f.uy;
        // Keep points within ROI bounds
        if (nx >= rx0 && nx <= rx1 && ny >= ry0 && ny <= ry1) {
          nextPts.push({ x: nx, y: ny });
          sideDys.push(f.uy);
        }
      }

      this.points[side] = nextPts;
      if (sideDys.length >= 3) {
        dys.push(median(sideDys));
      }
    }

    if (dys.length > 0) {
      const avgDy = dys.reduce((a, b) => a + b, 0) / dys.length;
      // Image Y points down -> shoulder rising = negative dy -> negate so inhale is positive
      // Normalize by frame height (240) so amplitude scale is comparable to normalized Pose coords
      this.cumulativeY += -avgDy / this.height;
    }

    this.prevPyr = currPyr;
    this.frameCount++;

    return {
      rawY: this.cumulativeY,
      pointsLeft: this.points.left,
      pointsRight: this.points.right,
      rois: this.rois,
      activePoints: this.points.left.length + this.points.right.length,
      width: this.width,
      height: this.height
    };
  }
}

