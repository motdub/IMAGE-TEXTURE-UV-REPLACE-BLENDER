/**
 * ============================================================================
 * app-state.js — CENTRAL SHARED STATE (single source of truth)
 * ----------------------------------------------------------------------------
 * Every module reads/writes this ONE object so the 3D viewport (left pane) and
 * the UV editor (right pane) always agree about what is selected and what is
 * being edited. Keeping all mutable state here (instead of scattered globals)
 * makes the data-flow easy for both humans and AI tools to follow.
 *
 * IMPORTANT MENTAL MODEL:
 *   - The imported .glb becomes ONE THREE.Mesh with an indexed BufferGeometry.
 *   - Each "point" the user edits is a *vertex* of that geometry (by index).
 *   - `selectedVertices` is a Set<number> of vertex indices. It is shared by
 *     BOTH panes: selecting in 3D highlights in UV and vice-versa.
 *   - Moving points in 3D edits geometry.attributes.position.
 *   - Moving points in the UV editor edits geometry.attributes.uv.
 * ============================================================================
 */

import * as THREE from 'three';

/**
 * The global application state. Imported as a singleton everywhere.
 * @typedef {Object} AppState
 */
export const state = {
  // --- Three.js core objects (assigned by core/scene.js during init) ---
  scene: null,
  camera: null,
  renderer: null,
  clock: null,

  // --- The imported model -----------------------------------------------
  // `model` holds everything about the currently loaded .glb. Null until a
  // file is imported. See io/glb-loader.js + mesh/editable-points.js.
  model: null, // { mesh, geometry, pointCloud, wireframe, vertexCount, triCount }

  // --- The chosen .png used for projection -------------------------------
  textureImage: null,   // raw HTMLImageElement (used by the UV canvas background)
  texture: null,        // THREE.Texture wrapping the image (applied to the mesh)

  // --- Selection (SHARED between both panes) -----------------------------
  // Set of vertex indices currently selected. This is THE selection.
  selectedVertices: new Set(),
  // Vertex index currently hovered in the 3D view (-1 = none).
  hoveredVertex: -1,

  // --- Projected faces (which triangles have received a UV projection) ---
  // Stores the index-buffer START OFFSET (a multiple of 3) of every triangle
  // that has been projected. Only these faces use the textured material + are
  // drawn in the UV editor; everything else stays the plain shaded model.
  projectedFaces: new Set(),

  // --- Weld groups (coincident vertices that share a 3D position) ---------
  // When a vertex is SPLIT to create a separate UV island (a "UV seam"), the
  // duplicate occupies the SAME 3D position as its source. To keep the 3D mesh
  // watertight, those coincident vertices must move together when grabbed in
  // the 3D view (even though their UVs are independent). `weldGroups` is an
  // Int32Array (one groupId per vertex); vertices sharing a groupId are
  // coincident and move as one. See mesh/uv-islands.js. Null until a model
  // loads (initialized by initWeldGroups).
  weldGroups: null,



  // --- Interaction modes -------------------------------------------------
  // 'vertex' | 'edge' | 'face'. Affects what a single click selects in 3D.
  selectMode: 'vertex',
  // 'idle' | 'grab' | 'rotate' | 'scale' | 'box'. The active tool.
  activeTool: 'idle',
  // null | 'x' | 'y' | 'z'. Axis constraint while transforming in 3D.
  axisLock: null,
  // Which pane currently has keyboard focus: 'view' (3D) or 'uv'.
  focusedPane: 'view',

  // --- X-ray (see-through) box select ------------------------------------
  // When FALSE (the default at startup), box select only grabs the points on
  // the surface FACING the camera — occluded (back-side) points are skipped, so
  // e.g. projecting eyes only lands them on the front of a head. When TRUE,
  // box select sees THROUGH the model and grabs every enclosed point on both
  // sides (the original behavior). Toggled by the X-ray button or Alt+Z.
  xrayEnabled: false,


  // --- Reusable scratch objects (avoid per-frame allocations) ------------
  raycaster: new THREE.Raycaster(),
  mouseNDC: new THREE.Vector2(),     // mouse in normalized device coords (-1..1)
  mouseScreen: new THREE.Vector2(),  // mouse in pixels relative to the 3D canvas

  // --- Pluggable callbacks (wired up in main.js) -------------------------
  // Called whenever the selection changes so every UI piece can refresh.
  onSelectionChanged: () => {},
  // Called whenever geometry.position changes (3D edit) so UV can re-read.
  onGeometryChanged: () => {},
  // Called whenever geometry.uv changes (UV edit) so the mesh re-textures.
  onUvChanged: () => {},
  // Called whenever mode/tool/axis changes so the HUD updates.
  onStatusChanged: () => {},
};

/**
 * Replace the entire selection with a new set of vertex indices, then notify.
 * @param {Iterable<number>} indices - Vertex indices to select.
 */
export function setSelection(indices) {
  state.selectedVertices = new Set(indices);
  state.onSelectionChanged();
}

/**
 * Add vertex indices to the current selection (additive / Shift-click), notify.
 * @param {Iterable<number>} indices - Vertex indices to add.
 */
export function addToSelection(indices) {
  for (const i of indices) state.selectedVertices.add(i);
  state.onSelectionChanged();
}

/**
 * Toggle a single vertex index in/out of the selection, then notify.
 * @param {number} index - Vertex index to toggle.
 */
export function toggleSelection(index) {
  if (state.selectedVertices.has(index)) state.selectedVertices.delete(index);
  else state.selectedVertices.add(index);
  state.onSelectionChanged();
}

/** Clear the entire selection and notify listeners. */
export function clearSelection() {
  state.selectedVertices.clear();
  state.onSelectionChanged();
}

/**
 * Toggle X-ray (see-through) box select on/off, then notify status listeners so
 * the HUD badge + toolbar button label update. OFF (default) = box select only
 * grabs the camera-facing side; ON = it selects through to the far side.
 * @returns {boolean} The new xrayEnabled value.
 */
export function toggleXray() {
  state.xrayEnabled = !state.xrayEnabled;
  state.onStatusChanged();
  return state.xrayEnabled;
}


/** Convenience: true when a model is loaded and has geometry. */
export function hasModel() {
  return !!(state.model && state.model.geometry);
}

/**
 * Initialize weld groups so every vertex starts in its own group (no
 * coincident duplicates yet). Call when a model loads or its vertex count
 * changes wholesale.
 * @param {number} count - Number of vertices in the geometry.
 */
export function initWeldGroups(count) {
  const g = new Int32Array(count);
  for (let i = 0; i < count; i++) g[i] = i;
  state.weldGroups = g;
}

/**
 * Make a freshly-appended duplicate vertex share its source's weld group, so
 * the two coincident vertices move together in 3D. Caller is responsible for
 * having grown the geometry buffers first.
 * @param {Int32Array} groups - The (already grown) weld-group array.
 * @param {number} src - The source vertex index being duplicated.
 * @param {number} dup - The new duplicate vertex index.
 */
export function linkWeldGroup(groups, src, dup) {
  groups[dup] = groups[src];
}

/**
 * Expand a set of vertex indices to include every coincident vertex (same weld
 * group). Used by 3D transforms so moving one seam point moves its twin too.
 * @param {Iterable<number>} indices - Seed vertex indices.
 * @returns {number[]} All vertices in the same weld groups as the seeds.
 */
export function weldMembersOf(indices) {
  const groups = state.weldGroups;
  if (!groups) return [...indices];
  // Collect the group ids we care about, then gather all members of those ids.
  const wantedGroups = new Set();
  for (const i of indices) wantedGroups.add(groups[i]);
  const out = [];
  for (let v = 0; v < groups.length; v++) {
    if (wantedGroups.has(groups[v])) out.push(v);
  }
  return out;
}

