/**
 * ============================================================================
 * project-from-view.js — "PROJECT FROM VIEW" UV MAPPING (Blender U > Project)
 * ----------------------------------------------------------------------------
 * Creates/updates the geometry's UV coordinates by projecting each 3D vertex
 * through the current camera, exactly like Blender's "Project from View". The
 * camera essentially acts as a slide projector: whatever you see in the 3D view
 * is how the .png image will be wrapped onto the model.
 *
 * Math:
 *   ndc = vertexWorld.project(camera)   // perspective divide -> [-1,1] cube
 *   u = ndc.x * 0.5 + 0.5               // remap X to [0,1]
 *   v = ndc.y * 0.5 + 0.5               // remap Y to [0,1]
 *
 * If a selection exists, only the selected vertices are (re)projected; this lets
 * the user project different parts of the model from different angles.
 * ============================================================================
 */

import * as THREE from 'three';
import { state, hasModel, setSelection } from '../core/app-state.js';
import { applyTextureToMesh } from './texture-project.js';
import { begin, commit } from '../edit/history.js';
import {
  markAllFacesProjected,
  addProjectedFaces,
  rebuildFaceGroups,
} from '../mesh/face-groups.js';
import { splitFacesForProjection } from '../mesh/uv-islands.js';
import { rebuildPointCloud } from '../mesh/editable-points.js';



/**
 * Project UVs from the current camera view onto the model.
 *
 * The `mode` controls which vertices are (re)projected:
 *   - 'auto'      (default): if any points are selected, project ONLY those;
 *                 otherwise project the whole model. This is what the toolbar
 *                 button + the P key use, so selecting a small region and
 *                 projecting only touches that region.
 *   - 'selection': force selection-only (no-op if nothing is selected).
 *   - 'all'       : force a whole-model projection regardless of selection.
 *
 * @param {'auto'|'selection'|'all'} [mode='auto'] - Which vertices to project.
 */
export function projectFromCurrentView(mode = 'auto') {
  if (!hasModel()) {
    console.warn('[project-from-view] No model loaded.');
    return;
  }
  const geo = state.model.geometry;
  const pos = geo.attributes.position;
  const count = pos.count;

  // Ensure a UV attribute exists (2 floats per vertex).
  let uvAttr = geo.attributes.uv;
  if (!uvAttr || uvAttr.count !== count) {
    uvAttr = new THREE.BufferAttribute(new Float32Array(count * 2), 2);
    geo.setAttribute('uv', uvAttr);
  }

  // Decide which vertices to project based on the mode + current selection.
  const hasSel = state.selectedVertices.size > 0;
  const useSelection = mode === 'selection' || (mode === 'auto' && hasSel);
  if (mode === 'selection' && !hasSel) {
    console.warn('[project-from-view] "selection" mode but nothing is selected.');
    return;
  }
  // Snapshot for undo (captures the PRE-split buffers + weld groups).
  begin();
  state.camera.updateMatrixWorld(); // ensure camera matrices are current

  let projectedCount;
  if (useSelection) projectedCount = projectSelection(geo);
  else projectedCount = projectAll(geo, count);

  rebuildFaceGroups();
  commit();

  // Apply the chosen image (if any) to the mesh material and refresh the UV UI.
  applyTextureToMesh();
  state.onUvChanged();
  console.log(`[project-from-view] Projected ${projectedCount} vertices (mode=${mode}, selection=${useSelection}).`);
}

/**
 * Whole-model projection: every vertex gets a UV and every face is textured.
 * @param {THREE.BufferGeometry} geo - The model geometry.
 * @param {number} count - Vertex count.
 * @returns {number} How many vertices were projected.
 */
function projectAll(geo, count) {
  const pos = geo.attributes.position;
  const uvAttr = geo.attributes.uv;
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).project(state.camera);
    uvAttr.setXY(i, v.x * 0.5 + 0.5, v.y * 0.5 + 0.5);
  }
  uvAttr.needsUpdate = true;
  markAllFacesProjected();
  return count;
}

/**
 * Selection projection: project only the selected region as its OWN UV island.
 * Vertices shared with previously-projected faces are first SPLIT (duplicated)
 * so this projection cannot disturb existing islands (see mesh/uv-islands.js).
 * @param {THREE.BufferGeometry} geo - The model geometry.
 * @returns {number} How many vertices were projected.
 */
function projectSelection(geo) {
  // Triangles whose three corners are ALL selected — the island to project.
  const faceOffsets = selectedFaceOffsets(geo);

  // Split shared boundary vertices so existing islands keep their UVs.
  const { dupMap, addedCount } = splitFacesForProjection(faceOffsets);
  if (addedCount > 0) rebuildPointCloud(); // grew the vertex buffers

  // Re-read attributes — a split REPLACES the position/uv BufferAttributes.
  const pos = geo.attributes.position;
  const uvAttr = geo.attributes.uv;

  // Gather the vertices to project: the island's (possibly duplicated) corners,
  // plus any stray selected vertices that weren't part of a complete face (so a
  // partial selection still projects, matching the original behaviour).
  const projectVerts = new Set();
  const index = geo.index;
  for (const t of faceOffsets) {
    projectVerts.add(index.getX(t));
    projectVerts.add(index.getX(t + 1));
    projectVerts.add(index.getX(t + 2));
  }
  for (const i of state.selectedVertices) {
    if (!dupMap.has(i)) projectVerts.add(i);
  }

  // Project each gathered vertex through the camera.
  const v = new THREE.Vector3();
  for (const i of projectVerts) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).project(state.camera);
    uvAttr.setXY(i, v.x * 0.5 + 0.5, v.y * 0.5 + 0.5);
  }
  uvAttr.needsUpdate = true;

  // Mark exactly these faces projected (the duplicates aren't in the selection,
  // so the all-corners-selected test can't be used here).
  addProjectedFaces(faceOffsets);

  // Move the selection onto the new island so the user can immediately tweak it
  // in the UV editor (and the coincident sources keep their own island).
  setSelection(projectVerts);
  return projectVerts.size;
}

/**
 * Find the index-buffer start offsets of every triangle whose three corners are
 * all in the current selection.
 * @param {THREE.BufferGeometry} geo - The model geometry.
 * @returns {number[]} Offsets (multiples of 3) of fully-selected faces.
 */
function selectedFaceOffsets(geo) {
  const index = geo.index;
  const sel = state.selectedVertices;
  const out = [];
  if (!index) return out;
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
    if (sel.has(a) && sel.has(b) && sel.has(c)) out.push(t);
  }
  return out;
}

