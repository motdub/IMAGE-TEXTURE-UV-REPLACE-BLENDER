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
  // Triangles whose three corners are ALL selected AND that face the camera —
  // the island to project. Back-facing triangles are dropped here so a
  // front-only projection (e.g. eyes) can never wrap onto the far side, even if
  // some back-side vertices slipped into the box selection.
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
    if (dupMap.has(i)) continue;
    // Skip stray selected vertices that face AWAY from the camera so a partial
    // selection can't paint the far side either (matches the face cull above).
    // X-ray ON keeps the original see-through behaviour.
    if (!state.xrayEnabled && !isVertexCameraFacing(geo, i)) continue;
    projectVerts.add(i);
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
 * all in the current selection. Unless X-ray is on, triangles whose surface
 * faces AWAY from the camera are dropped, so a view projection only paints the
 * side facing the user (e.g. eyes land on the front of a head, never the back).
 * @param {THREE.BufferGeometry} geo - The model geometry.
 * @returns {number[]} Offsets (multiples of 3) of fully-selected, front faces.
 */
function selectedFaceOffsets(geo) {
  const index = geo.index;
  const sel = state.selectedVertices;
  const out = [];
  if (!index) return out;
  const cull = !state.xrayEnabled;
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
    if (!(sel.has(a) && sel.has(b) && sel.has(c))) continue;
    if (cull && !isFaceCameraFacing(geo, a, b, c)) continue;
    out.push(t);
  }
  return out;
}

// --- Front-face (camera-facing) helpers ------------------------------------
// "Project from view" is a planar projection, so a vertex and the vertex
// directly behind it receive the SAME UV. Without culling, that mirrors the
// image onto the far side of the model. These helpers detect which geometry
// actually faces the camera so the projection only lands on the visible side.

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _nrm = new THREE.Vector3();
const _viewDir = new THREE.Vector3();
const _normalMat = new THREE.Matrix3();

/** Get the mesh world matrix (identity fallback) for transforming geometry. */
function meshWorldMatrix() {
  const mesh = state.model && state.model.mesh;
  if (!mesh) return null;
  mesh.updateMatrixWorld();
  return mesh.matrixWorld;
}

/**
 * True when triangle (a,b,c) faces the camera in world space. Computed from the
 * triangle's own geometric normal so it is robust regardless of mesh density.
 * @param {THREE.BufferGeometry} geo - The model geometry.
 * @param {number} a - First corner vertex index.
 * @param {number} b - Second corner vertex index.
 * @param {number} c - Third corner vertex index.
 * @returns {boolean} True if the triangle's front side points toward the camera.
 */
function isFaceCameraFacing(geo, a, b, c) {
  const pos = geo.attributes.position;
  const m = meshWorldMatrix();
  _vA.set(pos.getX(a), pos.getY(a), pos.getZ(a));
  _vB.set(pos.getX(b), pos.getY(b), pos.getZ(b));
  _vC.set(pos.getX(c), pos.getY(c), pos.getZ(c));
  if (m) { _vA.applyMatrix4(m); _vB.applyMatrix4(m); _vC.applyMatrix4(m); }
  _e1.subVectors(_vB, _vA);
  _e2.subVectors(_vC, _vA);
  _nrm.crossVectors(_e1, _e2); // face normal (length unimportant for sign test)
  // Direction from the triangle's centroid toward the camera.
  _viewDir.set(
    state.camera.position.x - (_vA.x + _vB.x + _vC.x) / 3,
    state.camera.position.y - (_vA.y + _vB.y + _vC.y) / 3,
    state.camera.position.z - (_vA.z + _vB.z + _vC.z) / 3,
  );
  return _nrm.dot(_viewDir) > 0;

}

/**
 * True when a single vertex's (shading) normal points toward the camera. Used
 * to cull stray, non-face selected vertices from a front-only projection.
 * @param {THREE.BufferGeometry} geo - The model geometry.
 * @param {number} i - Vertex index.
 * @returns {boolean} True if the vertex faces the camera (or normals missing).
 */
function isVertexCameraFacing(geo, i) {
  const normals = geo.attributes.normal;
  const pos = geo.attributes.position;
  if (!normals) return true; // no normals to judge by — keep it
  const m = meshWorldMatrix();
  _nrm.set(normals.getX(i), normals.getY(i), normals.getZ(i));
  if (m) {
    _normalMat.getNormalMatrix(m);
    _nrm.applyMatrix3(_normalMat).normalize();
  }
  _vA.set(pos.getX(i), pos.getY(i), pos.getZ(i));
  if (m) _vA.applyMatrix4(m);
  _viewDir.copy(state.camera.position).sub(_vA);
  return _nrm.dot(_viewDir) > 0;
}


