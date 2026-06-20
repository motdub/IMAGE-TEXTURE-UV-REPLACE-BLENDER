/**
 * ============================================================================
 * uv-transform.js — MOVE / SCALE / ROTATE SELECTED UV POINTS (RIGHT pane)
 * ----------------------------------------------------------------------------
 * Repositioning UV points re-wraps the image differently across those vertices.
 * Three keyboard tools (Blender-style) plus direct mouse dragging are offered:
 *
 *   G (grab)   : slide the selected UV points with the mouse.
 *   S (scale)  : scale the selection toward/away from its centroid.
 *   R (rotate) : rotate the selection around its centroid.
 *   (drag)     : press-and-drag a selected point with the mouse to move it.
 *
 * For all keyboard tools: move the mouse to preview, LEFT-click to confirm,
 * Esc to cancel (restoring the original UVs). Every operation is wrapped in the
 * undo history (begin -> mutate -> commit/discard) and edits geometry.uv,
 * notifying via state.onUvChanged() so the mesh re-textures + canvas redraws.
 * ============================================================================
 */

import { state, hasModel } from '../core/app-state.js';
import { canvasToUv, getUvCanvas, redrawUv } from './uv-canvas.js';
import { begin, commit, discard } from '../edit/history.js';

// 'idle' | 'grab' | 'scale' | 'rotate' (keyboard) | 'drag' (mouse).
let mode = 'idle';
let snapshot = [];               // [{ index, u, v }] captured when the op starts
let pivotUv = { u: 0.5, v: 0.5 };// UV-space centroid of the selection at start
const anchor = { x: 0, y: 0 };   // canvas-pixel position where the op began
let lastMouse = { x: 0, y: 0 };  // most recent canvas-pixel mouse position
let changed = false;             // did this op actually move anything?

/** Attach the persistent mouse tracker + grab confirm listener. Call once. */
export function initUvTransform() {
  const canvas = getUvCanvas();
  if (!canvas) return;
  canvas.addEventListener('mousemove', trackMouse);
  // A left click while a KEYBOARD op is live CONFIRMS the new positions.
  canvas.addEventListener('mousedown', (e) => {
    if (isKeyboardMode() && e.button === 0) { confirmUvOp(); e.preventDefault(); e.stopPropagation(); }
  }, true); // capture phase so we run before uv-selection's handler
}

/** True while any UV move (keyboard tool or mouse drag) is in progress. */
export function isUvBusy() { return mode !== 'idle'; }

/** True while a keyboard tool (grab/scale/rotate) is live (not a mouse drag). */
function isKeyboardMode() { return mode === 'grab' || mode === 'scale' || mode === 'rotate'; }

/** Record the cursor so keyboard tools know where movement is measured from. */
function trackMouse(e) {
  const rect = getUvCanvas().getBoundingClientRect();
  lastMouse = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  if (isKeyboardMode()) applyTransform(lastMouse.x, lastMouse.y);
}

/**
 * Start a keyboard tool on the current selection.
 * @param {'grab'|'scale'|'rotate'} tool - Which UV tool to start.
 * @returns {boolean} True if it actually started (a selection + UVs existed).
 */
function startTool(tool) {
  if (!hasModel() || !state.model.geometry.attributes.uv) return false;
  if (state.selectedVertices.size === 0) return false;
  captureSnapshot();
  begin();                      // snapshot buffers for undo
  anchor.x = lastMouse.x; anchor.y = lastMouse.y;
  changed = false;
  mode = tool;
  return true;
}

/** Begin a Blender-style keyboard GRAB. @returns {boolean} started? */
export function startUvGrab() { return startTool('grab'); }
/** Begin a keyboard SCALE about the selection centroid. @returns {boolean} */
export function startUvScale() { return startTool('scale'); }
/** Begin a keyboard ROTATE about the selection centroid. @returns {boolean} */
export function startUvRotate() { return startTool('rotate'); }

/**
 * Begin a direct mouse drag (grab) of the selected UV points.
 * @param {number} cx - Canvas X where the drag started.
 * @param {number} cy - Canvas Y where the drag started.
 */
export function beginUvDrag(cx, cy) {
  if (!hasModel() || !state.model.geometry.attributes.uv) return;
  if (state.selectedVertices.size === 0) return;
  captureSnapshot();
  begin();
  anchor.x = cx; anchor.y = cy;
  changed = false;
  mode = 'drag';
}

/**
 * Update a direct mouse drag to the current cursor position.
 * @param {number} cx - Current canvas X.
 * @param {number} cy - Current canvas Y.
 */
export function updateUvDrag(cx, cy) {
  if (mode === 'drag') applyTransform(cx, cy);
}

/** Finish a direct mouse drag, keeping the new UV positions (banks undo). */
export function endUvDrag() {
  if (mode !== 'drag') return;
  finishKeepingChanges();
}

/** Confirm a keyboard tool, keeping the moved UVs and returning to idle. */
export function confirmUvOp() {
  if (mode === 'idle') return;
  finishKeepingChanges();
}

/** Cancel any active UV op, restoring the original UVs from the snapshot. */
export function cancelUvOp() {
  if (mode === 'idle') return;
  const uv = state.model.geometry.attributes.uv;
  for (const s of snapshot) uv.setXY(s.index, s.u, s.v);
  uv.needsUpdate = true;
  discard();                    // operation made no net change
  mode = 'idle';
  snapshot = [];
  state.onUvChanged();
}

/** Shared finish path: commit undo only if something actually moved. */
function finishKeepingChanges() {
  if (changed) commit(); else discard();
  mode = 'idle';
  snapshot = [];
  redrawUv();
}

/** Snapshot the UVs of every selected vertex + compute their UV centroid. */
function captureSnapshot() {
  const uv = state.model.geometry.attributes.uv;
  snapshot = [];
  let su = 0, sv = 0;
  for (const i of state.selectedVertices) {
    const u = uv.getX(i), v = uv.getY(i);
    snapshot.push({ index: i, u, v });
    su += u; sv += v;
  }
  const n = Math.max(1, snapshot.length);
  pivotUv = { u: su / n, v: sv / n };
}

/**
 * Apply the active tool from the anchor to the current cursor position, then
 * flag the UV attribute + notify so the mesh re-textures live.
 * @param {number} cx - Current canvas X.
 * @param {number} cy - Current canvas Y.
 */
function applyTransform(cx, cy) {
  const uv = state.model.geometry.attributes.uv;
  if (mode === 'scale') {
    // Horizontal drag controls a uniform scale factor about the UV centroid.
    const factor = Math.max(0.01, 1 + (cx - anchor.x) * 0.005);
    for (const s of snapshot) {
      uv.setXY(s.index, pivotUv.u + (s.u - pivotUv.u) * factor,
                        pivotUv.v + (s.v - pivotUv.v) * factor);
    }
  } else if (mode === 'rotate') {
    // Horizontal drag controls the rotation angle about the UV centroid.
    const angle = (cx - anchor.x) * 0.01;
    const cosA = Math.cos(angle), sinA = Math.sin(angle);
    for (const s of snapshot) {
      const du = s.u - pivotUv.u, dv = s.v - pivotUv.v;
      uv.setXY(s.index, pivotUv.u + du * cosA - dv * sinA,
                        pivotUv.v + du * sinA + dv * cosA);
    }
  } else {
    // grab / drag: translate by the UV-space delta between anchor and cursor.
    const a = canvasToUv(anchor.x, anchor.y);
    const b = canvasToUv(cx, cy);
    const dU = b.u - a.u, dV = b.v - a.v;
    for (const s of snapshot) uv.setXY(s.index, s.u + dU, s.v + dV);
  }
  changed = true;
  uv.needsUpdate = true;
  state.onUvChanged();
}
