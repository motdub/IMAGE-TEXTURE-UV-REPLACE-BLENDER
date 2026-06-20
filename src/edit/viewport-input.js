/**
 * ============================================================================
 * viewport-input.js — MOUSE INPUT FOR THE 3D VIEWPORT (LEFT pane)
 * ----------------------------------------------------------------------------
 * Owns all LEFT-button + cursor behaviour on the 3D canvas (middle-button
 * navigation lives in core/camera-controls.js). Responsibilities:
 *   - Track the mouse in both NDC and pixel space (stored on app-state).
 *   - Hover-highlight the nearest point when idle.
 *   - Left click: confirm a transform, finish a box select, or select a point.
 *   - Box select: while state.activeTool === 'box', drag draws a rectangle and
 *     releasing selects the enclosed points.
 *   - Right click: cancel a transform (handled by shortcuts via Esc too).
 *   - Mark this pane as focused so the keyboard dispatcher targets the 3D view.
 *
 * The actual selection/transform math lives in selection-3d.js / transform-3d.js;
 * this module is purely the input plumbing that calls them.
 * ============================================================================
 */

import { state } from '../core/app-state.js';
import { leftPaneWidth } from '../core/scene.js';
import { updateHover, clickSelect, boxSelect } from './selection-3d.js';
import { isTransforming, applyTransform, confirmTransform, cancelTransform } from './transform-3d.js';

// Box-select drag bookkeeping (pixels relative to the 3D canvas).
let boxActive = false;       // true between pressing B and releasing the drag
let boxArmed = false;        // B pressed, waiting for the drag to actually start
let boxAdditive = false;     // whether the box adds to the current selection
const boxStart = { x: 0, y: 0 };
const boxEnd = { x: 0, y: 0 };

/** Attach all mouse listeners to the renderer canvas. Call once at startup. */
export function initViewportInput() {
  const canvas = state.renderer.domElement;
  canvas.addEventListener('mousemove', onMouseMove);
  canvas.addEventListener('mousedown', onMouseDown);
  canvas.addEventListener('contextmenu', onContextMenu);
  // Clicking into the 3D canvas focuses it for keyboard shortcuts.
  canvas.addEventListener('mouseenter', () => { state.focusedPane = 'view'; });
}

/**
 * Convert a mouse event to NDC + pixel coordinates and store them on state.
 * @param {MouseEvent} e - The mouse event from the 3D canvas.
 */
function updateMouse(e) {
  const rect = state.renderer.domElement.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  state.mouseScreen.set(px, py);
  state.mouseNDC.set(
    (px / leftPaneWidth()) * 2 - 1,
    -(py / window.innerHeight) * 2 + 1,
  );
  return { px, py };
}

/**
 * Mouse-move handler: feeds transforms, updates the box rectangle, or hovers.
 * @param {MouseEvent} e - The mouse event.
 */
function onMouseMove(e) {
  const { px, py } = updateMouse(e);
  if (isTransforming()) { applyTransform(); return; }   // live transform preview
  // After pressing B, moving the cursor rubber-bands the box from its anchor.
  if (boxArmed) {
    boxActive = true;                                   // we now have a real box
    boxEnd.x = px; boxEnd.y = py;
    drawBoxOverlay();
    return;
  }
  updateHover(px, py);                                  // idle: highlight nearest
}


/**
 * Mouse-down handler for the LEFT (0) and RIGHT (2) buttons.
 * @param {MouseEvent} e - The mouse event.
 */
function onMouseDown(e) {
  updateMouse(e);
  if (e.button === 0) {
    // A left click confirms a transform if one is active.
    if (isTransforming()) { confirmTransform(); return; }
    // Blender-style box select: B anchors the start, moving rubber-bands the
    // rectangle, and this LEFT click CONFIRMS the enclosed selection.
    if (boxArmed) { finishBoxSelect(); return; }
    // Otherwise it's a normal click selection (Shift = additive).
    clickSelect(state.mouseScreen.x, state.mouseScreen.y, e.shiftKey);
  } else if (e.button === 2) {
    // Right button cancels an active transform (context menu shown otherwise).
    if (isTransforming()) cancelTransform();
  }
}

/** Prevent the browser context menu so right-click can drive our own UI. */

function onContextMenu(e) { e.preventDefault(); }

/**
 * Arm box select (triggered by pressing B). The next drag draws the rectangle.
 * @param {boolean} additive - Whether the box adds to the existing selection.
 */
export function beginBoxSelect(additive) {
  if (!state.model) return;
  boxArmed = true;
  boxActive = false;
  boxAdditive = !!additive;
  state.activeTool = 'box';
  boxStart.x = state.mouseScreen.x; boxStart.y = state.mouseScreen.y;
  boxEnd.x = state.mouseScreen.x; boxEnd.y = state.mouseScreen.y;
  state.onStatusChanged();
}

/** Finish a box select: select enclosed points and reset state. */
function finishBoxSelect() {
  if (boxActive) boxSelect(boxStart.x, boxStart.y, boxEnd.x, boxEnd.y, boxAdditive);
  resetBox();
}

/** Cancel box select without selecting anything (Esc). */
export function cancelBoxSelect() { resetBox(); }

/** True while box select is armed or dragging. */
export function isBoxSelecting() { return boxArmed || boxActive; }

/** Reset all box-select state and hide the overlay rectangle. */
function resetBox() {
  boxArmed = false; boxActive = false;
  state.activeTool = 'idle';
  const overlay = document.getElementById('box-select-overlay');
  if (overlay) overlay.style.display = 'none';
  state.onStatusChanged();
}

/** Position + size the yellow rubber-band overlay div to match the drag. */
function drawBoxOverlay() {
  const overlay = document.getElementById('box-select-overlay');
  if (!overlay) return;
  const x = Math.min(boxStart.x, boxEnd.x);
  const y = Math.min(boxStart.y, boxEnd.y);
  overlay.style.display = 'block';
  overlay.style.left = x + 'px';
  overlay.style.top = y + 'px';
  overlay.style.width = Math.abs(boxEnd.x - boxStart.x) + 'px';
  overlay.style.height = Math.abs(boxEnd.y - boxStart.y) + 'px';
}
