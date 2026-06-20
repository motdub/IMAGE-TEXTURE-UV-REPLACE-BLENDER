/**
 * ============================================================================
 * uv-islands.js — SPLIT SHARED VERTICES INTO SEPARATE UV ISLANDS (UV SEAMS)
 * ----------------------------------------------------------------------------
 * The mesh is welded (see io/weld-vertices.js): adjacent triangles SHARE one
 * vertex at a common corner. UVs are stored PER VERTEX, so a shared corner can
 * only hold ONE uv. That is fine until two regions are projected from different
 * camera angles: projecting the second region would overwrite the shared
 * vertices' uv and corrupt the first region's mapping.
 *
 * The fix (exactly like a Blender "UV seam") is to DUPLICATE the shared corner
 * so each island gets its own uv. The duplicate sits at the SAME 3D position as
 * its source; we record both in the same WELD GROUP (app-state) so the 3D
 * transform tools still move them together and the surface never tears.
 *
 * `splitFacesForProjection(faceOffsets)` duplicates ONLY the vertices that a
 * face being projected shares with an ALREADY-projected face outside this set.
 * Vertices shared only with un-projected (plain) faces are left alone — the
 * plain material ignores uv, so overwriting them is harmless. This keeps the
 * number of duplicated vertices minimal.
 * ============================================================================
 */

import * as THREE from 'three';
import { state, hasModel, linkWeldGroup } from '../core/app-state.js';


/**
 * Duplicate the vertices that the faces in `faceOffsets` share with previously
 * projected faces, so projecting these faces won't disturb existing UV islands.
 * Mutates the geometry's position/normal/uv buffers + index values + the weld
 * groups in place. Does NOT touch state.projectedFaces (the caller adds the new
 * faces afterward) and does NOT rebuild the point cloud (the caller does, only
 * when vertices were actually added).
 *
 * @param {Iterable<number>} faceOffsets - Index-buffer START offsets (multiples
 *   of 3) of the triangles about to be projected.
 * @returns {{dupMap: Map<number,number>, addedCount: number}} The src->dup
 *   vertex remap that was applied and how many vertices were added.
 */
export function splitFacesForProjection(faceOffsets) {
  const result = { dupMap: new Map(), addedCount: 0 };
  if (!hasModel()) return result;

  const geo = state.model.geometry;
  const index = geo.index;
  if (!index) return result;

  const current = faceOffsets instanceof Set ? faceOffsets : new Set(faceOffsets);
  if (current.size === 0) return result;

  // --- 1. Vertices we must protect: used by an already-projected face that is
  //        NOT part of the set we are about to (re)project. -----------------
  const protectedVerts = new Set();
  for (const t of state.projectedFaces) {
    if (current.has(t)) continue;
    protectedVerts.add(index.getX(t));
    protectedVerts.add(index.getX(t + 1));
    protectedVerts.add(index.getX(t + 2));
  }
  if (protectedVerts.size === 0) return result; // first island → nothing to split

  // --- 2. Decide which corners of the current faces need a private copy. ----
  const oldCount = geo.attributes.position.count;
  const dupMap = result.dupMap;
  let next = oldCount;
  for (const t of current) {
    for (let k = 0; k < 3; k++) {
      const vi = index.getX(t + k);
      if (protectedVerts.has(vi) && !dupMap.has(vi)) dupMap.set(vi, next++);
    }
  }
  result.addedCount = dupMap.size;
  if (dupMap.size === 0) return result;

  const newCount = oldCount + dupMap.size;

  // --- 3. Grow the per-vertex attributes, copying source data into dups. ----
  growAttribute(geo, 'position', 3, newCount, dupMap);
  if (geo.attributes.normal) growAttribute(geo, 'normal', 3, newCount, dupMap);
  if (geo.attributes.uv) growAttribute(geo, 'uv', 2, newCount, dupMap);

  // --- 4. Grow the weld groups so each dup moves with its source in 3D. -----
  const oldGroups = state.weldGroups && state.weldGroups.length === oldCount
    ? state.weldGroups
    : identityGroups(oldCount);
  const newGroups = new Int32Array(newCount);
  newGroups.set(oldGroups);
  for (const [src, dup] of dupMap) linkWeldGroup(newGroups, src, dup);
  state.weldGroups = newGroups;

  // --- 5. Point the current faces at their private duplicates. --------------
  for (const t of current) {
    for (let k = 0; k < 3; k++) {
      const vi = index.getX(t + k);
      if (dupMap.has(vi)) index.setX(t + k, dupMap.get(vi));
    }
  }
  index.needsUpdate = true;

  return result;
}

/**
 * Grow a Float32 vertex attribute to `newCount` vertices, copying each source
 * vertex's data into its duplicate slot.
 * @param {THREE.BufferGeometry} geo - Geometry to mutate.
 * @param {string} name - Attribute name ('position'|'normal'|'uv').
 * @param {number} itemSize - Components per vertex.
 * @param {number} newCount - New vertex count.
 * @param {Map<number,number>} dupMap - src->dup index remap.
 */
function growAttribute(geo, name, itemSize, newCount, dupMap) {
  const old = geo.attributes[name].array;
  const arr = new Float32Array(newCount * itemSize);
  arr.set(old);
  for (const [src, dup] of dupMap) {
    for (let c = 0; c < itemSize; c++) {
      arr[dup * itemSize + c] = old[src * itemSize + c];
    }
  }
  geo.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
}

/** Build an identity weld-group array (each vertex in its own group). */
function identityGroups(count) {
  const g = new Int32Array(count);
  for (let i = 0; i < count; i++) g[i] = i;
  return g;
}
