/**
 * ============================================================================
 * uv-selection.js — MOUSE SELECTION INSIDE THE UV EDITOR (RIGHT pane)
 * ----------------------------------------------------------------------------
 * Lets the user pick + box-select UV points on the right-hand canvas, mirroring
 * the 3D viewport's behaviour. Because both panes share state.selectedVertices,
 * anything selected here instantly highlights in the 3D view and vice-versa.
 *
 * Interaction model (kept deliberately close to the 3D pane):
 *   - Move mouse over canvas  -> marks the UV pane focused (keyboard targets it).
 *   - Left click on a point   -> select it (Shift = toggle/add).
 *   - Left click empty space  -> begin a drag; if dragged, box-selects; a plain
 *                                click on empty space clears (unless Shift held).
 *   - If the click lands on an already-selected point, the drag instead MOVES
 *     the selected UV points (delegated to uv-transform.js) — direct dragging.
 *
 * All heavy lifting (coordinate mapping, picking, rect testing) is imported
 * from uv-canvas.js so the math stays in one place.
 * ============================================================================
 */

import { state, setSelection, toggleSelection, clearSelection, addToSelection } from '../core/app-state.js';
import { getUvCanvas, pickUvPointAt, uvPointsInRect, redrawUv } from './uv-canvas.js';
import { beginUvDrag, updateUvDrag, endUvDrag, isUvBusy } from './uv-transform.js';

// Drag bookkeeping in canvas-pixel space.
let dragging = false;      // a left-button drag is in progress
let movingPoints = false;  // the drag is moving selected points (not box-select)
let additive = false;      // Shift was held when the drag started
const start = { x: 0, y: 0 };
const end = { x: 0, y: 0 };

/** Attach mouse listeners to the UV canvas. Call once at startup. */
export function initUvSelection() {
  const canvas = getUvCanvas();
  if (!canvas) return;
  canvas.addEventListener('mouseenter', () => { state.focusedPane = 'uv'; });
  canvas.addEventListener('mousedown', onMouseDown);
  canvas.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
}

/** Convert a mouse event into canvas-local pixel coordinates. */
function localXY(e) {
  const rect = getUvCanvas().getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

/**
 * Mouse-down: decide between selecting a point, moving the selection, or
 * starting a box-select drag.
 * @param {MouseEvent} e - The mouse event.
 */
function onMouseDown(e) {
  if (e.button !== 0) return;            // only the left button selects/moves
  if (isUvBusy()) return;                // a keyboard 'G' grab owns the mouse
  state.focusedPane = 'uv';
  const { x, y } = localXY(e);
  start.x = x; start.y = y; end.x = x; end.y = y;
  additive = e.shiftKey;

  const hit = pickUvPointAt(x, y);
  if (hit >= 0 && state.selectedVertices.has(hit) && !additive) {
    // Pressed on an already-selected point: begin a direct move of the group.
    movingPoints = true;
    beginUvDrag(x, y);
  } else if (hit >= 0) {
    // Pressed on a point: select it now; a subsequent drag will move it.
    if (additive) toggleSelection(hit);
    else setSelection([hit]);
    movingPoints = true;
    beginUvDrag(x, y);
  } else {
    // Pressed empty space: this becomes a box-select (or a click-to-clear).
    movingPoints = false;
  }
  dragging = true;
}

/**
 * Mouse-move: move points, or update the box-select rectangle preview.
 * @param {MouseEvent} e - The mouse event.
 */
function onMouseMove(e) {
  const { x, y } = localXY(e);
  if (!dragging) return;
  end.x = x; end.y = y;
  if (movingPoints) { updateUvDrag(x, y); return; }
  // Box-select preview: just redraw (overlay rectangle drawn on top below).
  redrawUv();
  drawBoxRect();
}

/**
 * Mouse-up: finalize a move, a box-select, or a plain click on empty space.
 * @param {MouseEvent} e - The mouse event.
 */
function onMouseUp() {
  if (!dragging) return;
  dragging = false;
  if (movingPoints) { endUvDrag(); movingPoints = false; return; }

  const moved = Math.hypot(end.x - start.x, end.y - start.y) > 3;
  if (moved) {
    // It was a drag over empty space -> box select the enclosed points.
    const inside = uvPointsInRect(start.x, start.y, end.x, end.y);
    if (additive) addToSelection(inside);
    else setSelection(inside);
  } else if (!additive) {
    // A plain click on empty space clears the selection.
    clearSelection();
  }
  redrawUv();
}

/** Draw the translucent yellow box-select rectangle on top of the canvas. */
function drawBoxRect() {
  const canvas = getUvCanvas();
  const ctx = canvas.getContext('2d');
  const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
  const w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
  ctx.save();
  ctx.strokeStyle = '#ffd400';
  ctx.fillStyle = 'rgba(255,212,0,0.12)';
  ctx.lineWidth = 1;
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}
