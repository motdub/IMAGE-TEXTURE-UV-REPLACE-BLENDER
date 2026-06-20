/**
 * ============================================================================
 * mesh-sync.js — KEEP THE GEOMETRY, POINTS, WIREFRAME & NORMALS IN SYNC
 * ----------------------------------------------------------------------------
 * Small helper layer the transform tools call after moving vertices. Because
 * the point cloud SHARES the mesh's position buffer (see editable-points.js),
 * moving a vertex automatically moves both the surface and its point. This
 * module just handles the bookkeeping that does NOT happen for free:
 *   - flag the position attribute as needing a GPU re-upload
 *   - rebuild the wireframe edges
 *   - recompute normals (so lighting stays correct)
 *   - notify listeners (UV editor) that geometry changed
 *
 * It also exposes helpers to READ + WRITE individual vertex positions, used by
 * both the 3D transform tool and (indirectly) anything that edits geometry.
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from '../core/app-state.js';
import { refreshWireframe } from './editable-points.js';

/**
 * Read a single vertex position into a Vector3.
 * @param {number} index - Vertex index.
 * @param {THREE.Vector3} [out] - Optional target vector to write into.
 * @returns {THREE.Vector3} The vertex world position.
 */
export function getVertex(index, out = new THREE.Vector3()) {
  const p = state.model.geometry.attributes.position;
  return out.set(p.getX(index), p.getY(index), p.getZ(index));
}

/**
 * Write a single vertex position. Does NOT flag updates — batch many writes
 * then call commitPositions() once for efficiency.
 * @param {number} index - Vertex index.
 * @param {THREE.Vector3} v - New position.
 */
export function setVertex(index, v) {
  state.model.geometry.attributes.position.setXYZ(index, v.x, v.y, v.z);
}

/**
 * Finalize a batch of vertex writes: upload to GPU, rebuild wireframe edges,
 * recompute normals, and notify the UV editor. Call once after moving points.
 * @param {boolean} [recomputeNormals=true] - Whether to recompute normals.
 */
export function commitPositions(recomputeNormals = true) {
  if (!state.model) return;
  const geo = state.model.geometry;
  geo.attributes.position.needsUpdate = true;          // re-upload positions
  if (recomputeNormals) geo.computeVertexNormals();    // keep shading correct
  geo.computeBoundingSphere();                          // keep raycasting valid
  refreshWireframe();                                  // edges follow vertices
  state.onGeometryChanged();                           // let UV editor re-read
}

/**
 * Compute the average (centroid) world position of a set of vertex indices.
 * Used as the pivot for grab/rotate/scale transforms.
 * @param {Iterable<number>} indices - Vertex indices.
 * @returns {THREE.Vector3} The centroid (origin if the set is empty).
 */
export function centroidOf(indices) {
  const c = new THREE.Vector3();
  let n = 0;
  const tmp = new THREE.Vector3();
  for (const i of indices) { getVertex(i, tmp); c.add(tmp); n++; }
  return n > 0 ? c.divideScalar(n) : c;
}
