/**
 * ============================================================================
 * uv-canvas.js — THE INTERACTIVE 2D UV-UNWRAP EDITOR (RIGHT pane renderer)
 * ----------------------------------------------------------------------------
 * Draws the UV layout on the right-hand <canvas id="uv-canvas">:
 *   - Background = the chosen .png (or a checkerboard placeholder if none).
 *   - UV islands  = the model's triangles drawn in UV space (using the index +
 *                   geometry.attributes.uv) so the user can see the unwrap.
 *   - UV points   = one dot per vertex, colored to match the SHARED selection
 *                   (white idle / red selected) so selecting in 3D shows here.
 *
 * COORDINATE CONVENTION (UV space -> canvas pixels):
 *   x = u * width
 *   y = height - v * height     (v is flipped because canvas Y grows downward)
 * Two helpers (uvToCanvas / canvasToUv) centralize this mapping so selection,
 * picking and dragging all agree perfectly.
 *
 * This module only RENDERS + provides geometry/picking helpers. Mouse handling
 * lives in uv-selection.js and dragging in uv-transform.js.
 * ============================================================================
 */

import { state, hasModel } from '../core/app-state.js';
import { getProjectedVertices } from '../mesh/face-groups.js';


let canvas = null;   // the <canvas> element
let ctx = null;      // its 2D drawing context

// Radius (in canvas pixels) used both to draw points and to pick them.
const POINT_RADIUS_PX = 5;
const PICK_RADIUS_PX = 9;

// View transform: lets the user zoom (scroll wheel) and pan (middle-drag) the
// 2D image without changing any UV data. `scale` multiplies the base UV->pixel
// mapping; `offsetX/offsetY` shift it in canvas pixels. All coordinate helpers
// route through this so points, islands and the image stay perfectly aligned.
const view = { scale: 1, offsetX: 0, offsetY: 0 };
const MIN_SCALE = 0.1;
const MAX_SCALE = 40;

// Middle-button pan bookkeeping (canvas-pixel space).
let panning = false;
const panLast = { x: 0, y: 0 };

/** Grab the canvas, size it to its container, and draw once. Call at startup. */
export function initUvCanvas() {
  canvas = document.getElementById('uv-canvas');
  ctx = canvas.getContext('2d');
  resizeUvCanvas();
  window.addEventListener('resize', () => { resizeUvCanvas(); redrawUv(); });
  attachNavigation();
  redrawUv();
}

/** Mouse-event -> canvas-local pixel coordinates. */
function navLocalXY(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

/**
 * Wire up scroll-wheel zoom (cursor-centered) and middle-button pan. Kept here
 * (separate from selection/transform) to mirror how the 3D pane keeps camera
 * navigation apart from editing input.
 */
function attachNavigation() {
  // Wheel = cursor-centered zoom. passive:false so we can stop page scroll.
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const { x, y } = navLocalXY(e);
    const factor = Math.exp(-e.deltaY * 0.0015); // smooth, direction-correct
    zoomUvAt(x, y, factor);
  }, { passive: false });

  // Middle-button drag = pan.
  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 1) return; // 1 = middle mouse button
    e.preventDefault();
    panning = true;
    panLast.x = e.clientX; panLast.y = e.clientY;
  });
  window.addEventListener('mousemove', (e) => {
    if (!panning) return;
    panUv(e.clientX - panLast.x, e.clientY - panLast.y);
    panLast.x = e.clientX; panLast.y = e.clientY;
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 1) panning = false;
  });
  // Suppress the OS auto-scroll circle on middle-click inside the canvas.
  canvas.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });
}

/**
 * Zoom toward a canvas-pixel point so the UV coordinate under the cursor stays
 * put (like most image editors and the 3D viewport).
 * @param {number} cx - Canvas X to keep fixed.
 * @param {number} cy - Canvas Y to keep fixed.
 * @param {number} factor - Multiply current scale by this (>1 zoom in).
 */
export function zoomUvAt(cx, cy, factor) {
  if (!canvas) return;
  const newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, view.scale * factor));
  const applied = newScale / view.scale;
  if (applied === 1) return;
  // Keep (cx,cy) anchored: offset' = c - applied * (c - offset).
  view.offsetX = cx - applied * (cx - view.offsetX);
  view.offsetY = cy - applied * (cy - view.offsetY);
  view.scale = newScale;
  redrawUv();
}

/**
 * Pan the view by a pixel delta (e.g. from a middle-button drag).
 * @param {number} dx - Horizontal pixels to shift.
 * @param {number} dy - Vertical pixels to shift.
 */
export function panUv(dx, dy) {
  view.offsetX += dx;
  view.offsetY += dy;
  redrawUv();
}

/** Reset zoom/pan back to the default 1:1 fit. */
export function resetUvView() {
  view.scale = 1; view.offsetX = 0; view.offsetY = 0;
  redrawUv();
}


/** Match the canvas pixel resolution to its CSS box (keeps it crisp). */
export function resizeUvCanvas() {
  if (!canvas) return;
  const wrap = canvas.parentElement;
  canvas.width = wrap.clientWidth;
  canvas.height = wrap.clientHeight;
}

/** Convenience accessor used by selection/transform modules. */
export function getUvCanvas() { return canvas; }

/**
 * Convert a UV coordinate (0..1) to canvas pixel coordinates, applying the
 * current zoom/pan view transform so points/islands track the zoomed image.
 * @param {number} u - U coordinate (0..1).
 * @param {number} v - V coordinate (0..1).
 * @returns {{x:number, y:number}} Pixel position on the canvas.
 */
export function uvToCanvas(u, v) {
  const baseX = u * canvas.width;
  const baseY = canvas.height - v * canvas.height;
  return {
    x: view.offsetX + baseX * view.scale,
    y: view.offsetY + baseY * view.scale,
  };
}

/**
 * Convert canvas pixel coordinates back into a UV coordinate (0..1), inverting
 * the current zoom/pan view transform.
 * @param {number} cx - Canvas X in pixels.
 * @param {number} cy - Canvas Y in pixels.
 * @returns {{u:number, v:number}} UV coordinate.
 */
export function canvasToUv(cx, cy) {
  const baseX = (cx - view.offsetX) / view.scale;
  const baseY = (cy - view.offsetY) / view.scale;
  return { u: baseX / canvas.width, v: 1 - baseY / canvas.height };
}


/**
 * Find the vertex whose UV point is closest to a canvas pixel, within range.
 * @param {number} cx - Canvas X in pixels.
 * @param {number} cy - Canvas Y in pixels.
 * @returns {number} Closest vertex index, or -1 if none within PICK_RADIUS_PX.
 */
export function pickUvPointAt(cx, cy) {
  if (!hasModel()) return -1;
  const uv = state.model.geometry.attributes.uv;
  if (!uv) return -1;
  let best = -1, bestDist = PICK_RADIUS_PX;
  for (let i = 0; i < uv.count; i++) {
    const p = uvToCanvas(uv.getX(i), uv.getY(i));
    const d = Math.hypot(p.x - cx, p.y - cy);
    if (d < bestDist) { bestDist = d; best = i; }
  }
  return best;
}

/**
 * Find every vertex whose UV point falls inside a canvas-pixel rectangle.
 * @param {number} x1 - Rect left.   @param {number} y1 - Rect top.
 * @param {number} x2 - Rect right.  @param {number} y2 - Rect bottom.
 * @returns {number[]} Indices of enclosed UV points.
 */
export function uvPointsInRect(x1, y1, x2, y2) {
  const out = [];
  if (!hasModel()) return out;
  const uv = state.model.geometry.attributes.uv;
  if (!uv) return out;
  const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
  for (let i = 0; i < uv.count; i++) {
    const p = uvToCanvas(uv.getX(i), uv.getY(i));
    if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) out.push(i);
  }
  return out;
}

/** Full redraw of the UV editor. Cheap enough to call on any change. */
export function redrawUv() {
  if (!ctx) return;
  drawBackground();
  if (!hasModel() || !state.model.geometry.attributes.uv) {
    drawNoUvHint();
    return;
  }
  drawIslands();
  drawPoints();
}

/**
 * Paint the chosen image as the backdrop, or a checkerboard if none loaded.
 * The image is drawn through the current zoom/pan view transform so it tracks
 * the UV points exactly. The checkerboard placeholder fills the whole viewport
 * regardless of zoom (it is just a backdrop, not anchored to UV space).
 */
function drawBackground() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (state.textureImage) {
    // The image spans UV (0,0)-(1,1); map those corners through the transform.
    const topLeft = uvToCanvas(0, 1);      // UV (0,1) -> top-left pixel
    const w = canvas.width * view.scale;
    const h = canvas.height * view.scale;
    ctx.drawImage(state.textureImage, topLeft.x, topLeft.y, w, h);
    // Dim slightly so bright UV lines stay readable over busy images.
    ctx.fillStyle = 'rgba(10,10,20,0.25)';
    ctx.fillRect(topLeft.x, topLeft.y, w, h);
  } else {
    drawCheckerboard();
  }
}


/** A simple gray checkerboard placeholder shown until a .png is loaded. */
function drawCheckerboard() {
  const tile = 32;
  for (let y = 0; y < canvas.height; y += tile) {
    for (let x = 0; x < canvas.width; x += tile) {
      const odd = ((x / tile) + (y / tile)) % 2 === 0;
      ctx.fillStyle = odd ? '#2a2a3e' : '#22222e';
      ctx.fillRect(x, y, tile, tile);
    }
  }
}

/**
 * Draw ONLY the projected triangles in UV space. Un-projected faces still sit
 * at UV (0,0), so drawing them would streak lines to the canvas corner — we
 * skip them entirely and only reveal islands the user has actually projected.
 */
function drawIslands() {
  const geo = state.model.geometry;
  const uv = geo.attributes.uv;
  const index = geo.index;
  if (!index) return;
  ctx.strokeStyle = 'rgba(120,180,255,0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const t of state.projectedFaces) {
    triPath(uv, index.getX(t), index.getX(t + 1), index.getX(t + 2));
  }
  ctx.stroke();
}


/** Add one triangle outline (3 vertex indices) to the current path. */
function triPath(uv, a, b, c) {
  const pa = uvToCanvas(uv.getX(a), uv.getY(a));
  const pb = uvToCanvas(uv.getX(b), uv.getY(b));
  const pc = uvToCanvas(uv.getX(c), uv.getY(c));
  ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y);
  ctx.lineTo(pc.x, pc.y); ctx.lineTo(pa.x, pa.y);
}

/**
 * Draw a dot per UV vertex that belongs to a projected face (or is selected),
 * red when selected (shared state) else white. Vertices that have never been
 * projected sit at UV (0,0) and would otherwise pile up in the corner, so we
 * skip them unless they are part of the current selection.
 */
function drawPoints() {
  const uv = state.model.geometry.attributes.uv;
  const projected = getProjectedVertices();
  for (let i = 0; i < uv.count; i++) {
    const selected = state.selectedVertices.has(i);
    if (!selected && !projected.has(i)) continue; // hide un-projected clutter
    const p = uvToCanvas(uv.getX(i), uv.getY(i));
    ctx.fillStyle = selected ? '#ff3300' : '#ffffff';
    ctx.beginPath();
    ctx.arc(p.x, p.y, selected ? POINT_RADIUS_PX + 1 : POINT_RADIUS_PX, 0, Math.PI * 2);
    ctx.fill();
  }
}


/** Centered hint shown when there is no UV data to display yet. */
function drawNoUvHint() {
  ctx.fillStyle = 'rgba(200,210,230,0.7)';
  ctx.font = '15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Load a .glb, then "Project from View" to create UVs',
    canvas.width / 2, canvas.height / 2);
  ctx.textAlign = 'start';
}
