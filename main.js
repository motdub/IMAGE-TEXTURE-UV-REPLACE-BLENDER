/**
 * ============================================================================
 * main.js — APPLICATION ENTRY POINT / WIRING (bootstrap everything)
 * ----------------------------------------------------------------------------
 * This is the ONLY file that knows about every subsystem. It:
 *   1. Initializes the 3D scene, camera controls, and input handlers.
 *   2. Initializes the UV editor canvas, its selection + transform handlers.
 *   3. Initializes the HUD and the right-click context menu.
 *   4. Wires the shared app-state callbacks so a change in one pane ripples to
 *      every interested piece of UI (single source of truth -> reactive UI).
 *   5. Hooks the four toolbar buttons (Import .glb / Load .png / Project from
 *      View / Export .glb) to their respective IO + projection actions.
 *
 * Mental model of the data-flow (see core/app-state.js for the state shape):
 *   selection change -> recolor 3D points + redraw UV + update HUD + info text
 *   geometry change  -> redraw UV (UVs are still valid, points just moved in 3D)
 *   uv change        -> redraw UV + the mesh re-textures via texture-project
 *   status change    -> update HUD badges (mode / tool / axis)
 * ============================================================================
 */

import * as THREE from 'three';
import { state, toggleXray } from './src/core/app-state.js';

import { initScene, startRenderLoop } from './src/core/scene.js';
import { initCameraControls, focusOn } from './src/core/camera-controls.js';
import { initViewportInput } from './src/edit/viewport-input.js';
import { initShortcuts } from './src/edit/shortcuts.js';

import { loadGlb } from './src/io/glb-loader.js';
import { loadPng } from './src/io/png-loader.js';
import { exportGlb } from './src/io/glb-exporter.js';

import { buildEditablePoints, refreshPointColors } from './src/mesh/editable-points.js';

import { initUvCanvas, redrawUv } from './src/uv/uv-canvas.js';
import { initUvSelection } from './src/uv/uv-selection.js';
import { initUvTransform } from './src/uv/uv-transform.js';
import { projectFromCurrentView } from './src/uv/project-from-view.js';
import { applyTextureToMesh } from './src/uv/texture-project.js';

import { initContextMenu } from './src/ui/context-menu.js';
import { initHud, updateHud } from './src/ui/hud.js';

// ---------------------------------------------------------------------------
// 1) BOOT THE SUBSYSTEMS (order matters: scene first so the canvas exists).
// ---------------------------------------------------------------------------
initScene();              // create renderer/scene/camera + append canvas
initCameraControls();     // middle-mouse orbit/pan, wheel zoom
initViewportInput();      // left-click select / box select / transform confirm
initShortcuts();          // global Blender-style keyboard dispatcher

initUvCanvas();           // right-pane 2D UV editor renderer
initUvSelection();        // UV point selecting + box select + direct drag
initUvTransform();        // UV keyboard grab + drag math (mouse tracker)

initContextMenu();        // right-click "Project from View" menu on 3D canvas
initHud();                // status panel

startRenderLoop();        // begin drawing the 3D view every frame

// ---------------------------------------------------------------------------
// 2) WIRE THE SHARED STATE CALLBACKS (the reactive glue between panes).
// ---------------------------------------------------------------------------
// Selection changed anywhere -> recolor 3D points, redraw UV, refresh HUD+info.
state.onSelectionChanged = () => {
  refreshPointColors();
  redrawUv();
  updateHud();
  updateModelInfo();
};

// 3D vertices moved -> the UVs are unchanged but the points moved; redraw UV.
state.onGeometryChanged = () => {
  redrawUv();
};

// UVs edited (projection or UV move) -> re-bind texture + redraw UV editor.
state.onUvChanged = () => {
  applyTextureToMesh();
  redrawUv();
};

// Mode/tool/axis changed -> refresh the HUD badges.
state.onStatusChanged = () => {
  updateHud();
};

// ---------------------------------------------------------------------------
// 3) HOOK THE TOOLBAR BUTTONS + HIDDEN FILE INPUTS.
// ---------------------------------------------------------------------------
const glbInput = document.getElementById('glb-file-input');
const pngInput = document.getElementById('png-file-input');

// --- Import .glb -----------------------------------------------------------
document.getElementById('btn-import-glb').addEventListener('click', () => glbInput.click());
glbInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const { geometry, vertexCount, triCount } = await loadGlb(file);
    buildEditablePoints(geometry);                 // create mesh + points cloud
    state.selectedVertices.clear();                // fresh model -> no selection
    focusOn(centerOf(geometry));                   // aim the camera at the model
    state.onSelectionChanged();                    // repaint everything
    console.log(`[main] Imported model: ${vertexCount} verts, ${triCount} tris.`);
  } catch (err) {
    console.error(err);
    alert('Failed to import .glb: ' + err.message);
  } finally {
    glbInput.value = ''; // allow re-importing the same file
  }
});

// --- Load .png -------------------------------------------------------------
document.getElementById('btn-load-png').addEventListener('click', () => pngInput.click());
pngInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const { image, texture } = await loadPng(file);
    state.textureImage = image;     // backdrop for the UV editor
    state.texture = texture;        // map applied to the mesh
    applyTextureToMesh();           // show it on the model (if UVs exist)
    redrawUv();                     // show it under the UV islands
    updateModelInfo();
  } catch (err) {
    console.error(err);
    alert('Failed to load image: ' + err.message);
  } finally {
    pngInput.value = '';
  }
});

// --- Project from View -----------------------------------------------------
// 'auto' = project only the selected points if any are selected, otherwise the
// whole model. This way selecting a small region and projecting only affects it.
document.getElementById('btn-project-view').addEventListener('click', () => {
  projectFromCurrentView('auto');
});

// --- X-ray toggle ----------------------------------------------------------
// OFF (default): box select only grabs the camera-facing side of the model.
// ON: box select sees through and grabs both sides (the original behavior).
document.getElementById('btn-xray').addEventListener('click', () => {
  toggleXray();
});


// --- Export .glb -----------------------------------------------------------

document.getElementById('btn-export-glb').addEventListener('click', () => {
  exportGlb();
});

// ---------------------------------------------------------------------------
// 4) SMALL HELPERS.
// ---------------------------------------------------------------------------
/**
 * Compute the world-space center of a geometry (for camera framing).
 * @param {THREE.BufferGeometry} geometry - The model geometry.
 * @returns {THREE.Vector3} The bounding-sphere center.
 */
function centerOf(geometry) {
  geometry.computeBoundingSphere();
  return geometry.boundingSphere ? geometry.boundingSphere.center.clone() : new THREE.Vector3();
}

/** Update the bottom-of-UV-pane info line with model + image stats. */
function updateModelInfo() {
  const el = document.getElementById('uv-model-info');
  if (!el) return;
  if (!state.model) { el.textContent = 'No model loaded'; return; }
  const { vertexCount, triCount } = state.model;
  const sel = state.selectedVertices.size;
  const img = state.textureImage
    ? `${state.textureImage.naturalWidth}×${state.textureImage.naturalHeight} image`
    : 'no image';
  el.textContent = `${vertexCount} verts · ${triCount} tris · ${sel} selected · ${img}`;
}

// Paint the initial (empty) info line.
updateModelInfo();
console.log('[main] App initialized. Import a .glb to begin.');
