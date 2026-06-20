/**
 * ============================================================================
 * shortcuts.js — CENTRAL BLENDER-STYLE KEYBOARD DISPATCHER
 * ----------------------------------------------------------------------------
 * One global keydown listener routes keys based on which pane has focus:
 *   - When the UV editor (right pane) is focused, G/B/Esc drive UV transforms.
 *   - Otherwise the 3D viewport (left pane) receives the shortcut.
 *
 * 3D shortcuts:
 *   1 / 2 / 3  : set select mode (vertex / edge / face label in HUD)
 *   A          : select all points       Alt+A : deselect all
 *   B          : begin box select (drag a rectangle, release to select)
 *   G / R / S  : start grab / rotate / scale transform
 *   X / Y / Z  : axis-lock during an active transform
 *   Esc        : cancel active transform / box select
 *   P          : Project UVs from the current view
 *
 * The dispatcher imports the small, focused action modules and simply calls
 * them — it owns no logic itself, keeping this file short and readable.
 * ============================================================================
 */

import { state, toggleXray } from '../core/app-state.js';

import { selectAll, deselectAll } from './selection-3d.js';
import { startTransform, setAxisLock, isTransforming, cancelTransform } from './transform-3d.js';
import { beginBoxSelect, cancelBoxSelect, isBoxSelecting } from './viewport-input.js';
import { startUvGrab, startUvScale, startUvRotate, cancelUvOp, isUvBusy } from '../uv/uv-transform.js';
import { projectFromCurrentView } from '../uv/project-from-view.js';
import { undo, redo } from './history.js';


/** Attach the single global keyboard listener. Call once at startup. */
export function initShortcuts() {
  window.addEventListener('keydown', onKeyDown);
}

/**
 * Master keydown handler. Determines the focused pane and dispatches.
 * @param {KeyboardEvent} e - The keyboard event.
 */
function onKeyDown(e) {
  const k = e.key.toLowerCase();

  // ---- Global UNDO / REDO (works regardless of focused pane) -------------
  // Ctrl/Cmd+Z = undo, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y = redo.
  if ((e.ctrlKey || e.metaKey) && k === 'z') {
    if (e.shiftKey) redo(); else undo();
    e.preventDefault();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { redo(); e.preventDefault(); return; }

  // ---- X-ray toggle (Alt+Z, like Blender) -------------------------------
  // OFF (default) = box select only grabs the camera-facing side; ON = both
  // sides. Works regardless of which pane is focused.
  if (e.altKey && k === 'z') { toggleXray(); e.preventDefault(); return; }


  // ---- UV editor focused: route grab/scale/rotate/cancel there -----------
  if (state.focusedPane === 'uv') {
    if (k === 'g') { if (startUvGrab()) e.preventDefault(); return; }
    if (k === 's') { if (startUvScale()) e.preventDefault(); return; }
    if (k === 'r') { if (startUvRotate()) e.preventDefault(); return; }
    if (k === 'escape') { if (isUvBusy()) { cancelUvOp(); e.preventDefault(); } return; }
    // fall through for keys the UV editor ignores
  }


  // ---- 3D viewport shortcuts --------------------------------------------
  // Select-mode labels (selection itself is always vertex-based here).
  if (k === '1') { state.selectMode = 'vertex'; state.onStatusChanged(); return; }
  if (k === '2') { state.selectMode = 'edge'; state.onStatusChanged(); return; }
  if (k === '3') { state.selectMode = 'face'; state.onStatusChanged(); return; }

  // Select all / deselect all.
  if (k === 'a') {
    if (e.altKey) deselectAll();
    else selectAll();
    e.preventDefault();
    return;
  }

  // Box select (only when idle).
  if (k === 'b' && !isTransforming()) { beginBoxSelect(e.shiftKey); e.preventDefault(); return; }

  // Start transforms (only when idle, with a selection).
  if (k === 'g' && !isTransforming()) { startTransform('grab'); e.preventDefault(); return; }
  if (k === 'r' && !isTransforming()) { startTransform('rotate'); e.preventDefault(); return; }
  if (k === 's' && !isTransforming()) { startTransform('scale'); e.preventDefault(); return; }

  // Axis locks (only meaningful while transforming).
  if ((k === 'x' || k === 'y' || k === 'z') && isTransforming()) { setAxisLock(k); e.preventDefault(); return; }

  // Project UVs from the current camera view.
  if (k === 'p') { projectFromCurrentView(); e.preventDefault(); return; }

  // Escape cancels whatever modal operation is active.
  if (k === 'escape') {
    if (isTransforming()) cancelTransform();
    else if (isBoxSelecting()) cancelBoxSelect();
    e.preventDefault();
  }
}
