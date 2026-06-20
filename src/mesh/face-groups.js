/**
 * ============================================================================
 * face-groups.js — PER-FACE MATERIAL GROUPS FOR SELECTIVE PROJECTION
 * ----------------------------------------------------------------------------
 * The mesh uses a TWO-material array (see editable-points.js):
 *   material[0] = plain blue shaded look (un-projected faces)
 *   material[1] = the textured look that samples the chosen .png via UVs
 *
 * A triangle only shows the image once it has been "projected". We remember
 * those triangles in state.projectedFaces (a Set of index-buffer START offsets,
 * i.e. multiples of 3) and translate that set into THREE geometry GROUPS so the
 * GPU draws projected faces with the textured material and everything else with
 * the plain material. Because neighbouring faces stay on the plain material,
 * the image NEVER bleeds across shared (welded) corner vertices.
 *
 * This module owns all reads/writes of state.projectedFaces so the logic lives
 * in one small, well-documented place.
 * ============================================================================
 */

import { state, hasModel } from '../core/app-state.js';

/** Forget every projected face (call when a fresh model is loaded). */
export function resetProjectedFaces() {
  state.projectedFaces = new Set();
}

/** Replace the projected-face set wholesale (used by undo/redo restore). */
export function setProjectedFaces(iterable) {
  state.projectedFaces = new Set(iterable);
}

/** Snapshot the current projected-face set as a plain array (for history). */
export function getProjectedFacesArray() {
  return [...state.projectedFaces];
}

/**
 * Mark every triangle whose THREE corners are all currently selected as
 * projected. This is what "Project Selection from View" accumulates so a small
 * region can be textured without touching its neighbours.
 * @returns {number} How many faces are projected in total afterwards.
 */
export function markSelectedFacesProjected() {
  if (!hasModel()) return 0;
  const index = state.model.geometry.index;
  if (!index) return state.projectedFaces.size;
  const sel = state.selectedVertices;
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
    if (sel.has(a) && sel.has(b) && sel.has(c)) state.projectedFaces.add(t);
  }
  return state.projectedFaces.size;
}

/**
 * Mark a specific set of triangles (by index-buffer start offset) as projected.
 * Used after a UV-seam split, where the projected island's faces now reference
 * duplicate vertices that are NOT in state.selectedVertices, so the
 * all-corners-selected test can't detect them.
 * @param {Iterable<number>} offsets - Index-buffer START offsets to mark.
 */
export function addProjectedFaces(offsets) {
  for (const t of offsets) state.projectedFaces.add(t);
}

/** Mark EVERY triangle as projected (used by whole-model projection). */
export function markAllFacesProjected() {

  if (!hasModel()) return;
  const index = state.model.geometry.index;
  if (!index) return;
  for (let t = 0; t < index.count; t += 3) state.projectedFaces.add(t);
}

/**
 * Build the set of vertex indices used by ANY projected face. The UV editor
 * uses this to draw only the relevant points (so un-projected verts sitting at
 * UV 0,0 don't clutter the canvas).
 * @returns {Set<number>} Vertex indices belonging to projected faces.
 */
export function getProjectedVertices() {
  const out = new Set();
  if (!hasModel()) return out;
  const index = state.model.geometry.index;
  if (!index) return out;
  for (const t of state.projectedFaces) {
    out.add(index.getX(t));
    out.add(index.getX(t + 1));
    out.add(index.getX(t + 2));
  }
  return out;
}

/**
 * Rebuild geometry groups from state.projectedFaces so the renderer draws
 * projected faces with material[1] (textured) and the rest with material[0]
 * (plain). Consecutive faces of the same material are merged into a single
 * group to keep the draw-call count low.
 */
export function rebuildFaceGroups() {
  if (!hasModel()) return;
  const geo = state.model.geometry;
  const index = geo.index;
  if (!index) return;

  geo.clearGroups();
  const projected = state.projectedFaces;
  let runStart = 0;                 // index offset where the current run began
  let runMat = matFor(0, projected);// material index of the current run

  for (let t = 3; t < index.count; t += 3) {
    const m = matFor(t, projected);
    if (m !== runMat) {             // material changed -> close the current run
      geo.addGroup(runStart, t - runStart, runMat);
      runStart = t;
      runMat = m;
    }
  }
  // Close the final run (covers all faces so every triangle renders).
  geo.addGroup(runStart, index.count - runStart, runMat);
}

/** Material index for the face starting at offset t: 1 if projected else 0. */
function matFor(t, projected) {
  return projected.has(t) ? 1 : 0;
}
