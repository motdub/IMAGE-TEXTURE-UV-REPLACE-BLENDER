/**
 * ============================================================================
 * hud.js — HEADS-UP DISPLAY (mode / tool / axis / selection readout)
 * ----------------------------------------------------------------------------
 * Reflects the shared app-state into the small status panel on the 3D pane:
 *   #hud-mode     : VERTEX / EDGE / FACE  (from state.selectMode)
 *   #hud-tool     : IDLE / GRAB / ROTATE / SCALE / BOX  (from state.activeTool)
 *   #hud-axis     : X / Y / Z badge, shown only while an axis lock is active
 *   #hud-selected : how many points are currently selected
 *
 * It is purely presentational: it READS state and updates DOM text + CSS badge
 * classes. main.js wires state.onStatusChanged + state.onSelectionChanged to
 * updateHud() so the panel always matches reality.
 * ============================================================================
 */

import { state } from '../core/app-state.js';

// Cached DOM references (looked up once in initHud).
let elMode, elTool, elAxis, elSelected, elXray, btnXray;

/** Cache the HUD elements and paint the initial state. Call once at startup. */
export function initHud() {
  elMode = document.getElementById('hud-mode');
  elTool = document.getElementById('hud-tool');
  elAxis = document.getElementById('hud-axis');
  elSelected = document.getElementById('hud-selected');
  elXray = document.getElementById('hud-xray');
  btnXray = document.getElementById('btn-xray');
  updateHud();
}

/** Refresh every HUD field from the current state. Cheap; call on any change. */
export function updateHud() {
  if (!elMode) return;
  updateModeBadge();
  updateToolBadge();
  updateAxisBadge();
  updateSelectedCount();
  updateXrayBadge();
}


/** Mode badge: VERTEX / EDGE / FACE with a matching color class. */
function updateModeBadge() {
  const mode = state.selectMode; // 'vertex' | 'edge' | 'face'
  elMode.textContent = mode.toUpperCase();
  elMode.className = 'badge badge-' + mode;
}

/** Tool badge: IDLE / GRAB / ROTATE / SCALE / BOX with a matching color class. */
function updateToolBadge() {
  const tool = state.activeTool; // 'idle' | 'grab' | 'rotate' | 'scale' | 'box'
  elTool.textContent = tool.toUpperCase();
  elTool.className = 'badge badge-' + tool;
}

/** Axis badge: only visible while a transform has an X/Y/Z constraint. */
function updateAxisBadge() {
  if (state.axisLock) {
    elAxis.textContent = state.axisLock.toUpperCase();
    elAxis.style.display = '';
  } else {
    elAxis.style.display = 'none';
  }
}

/** Selection readout: a friendly count of currently selected points. */
function updateSelectedCount() {
  const n = state.selectedVertices.size;
  elSelected.textContent = n === 0 ? 'None' : `${n} point${n === 1 ? '' : 's'}`;
}

/**
 * X-ray badge + toolbar button label. ON = box select sees through to the far
 * side; OFF (default) = only the camera-facing side is box-selected.
 */
function updateXrayBadge() {
  const on = state.xrayEnabled;
  if (elXray) {
    elXray.textContent = on ? 'ON' : 'OFF';
    // Reuse existing badge colors: green-ish 'grab' when on, grey 'idle' when off.
    elXray.className = 'badge badge-' + (on ? 'grab' : 'idle');
  }
  if (btnXray) btnXray.textContent = on ? 'X-ray: On' : 'X-ray: Off';
}

