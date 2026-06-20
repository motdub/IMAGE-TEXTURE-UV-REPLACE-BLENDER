/**
 * ============================================================================
 * selection-3d.js — SELECT EDITABLE POINTS IN THE 3D VIEWPORT
 * ----------------------------------------------------------------------------
 * Handles, for the LEFT pane:
 *   - hover detection (nearest point under the cursor -> yellow highlight)
 *   - single click selection (nearest point; Shift toggles/adds)
 *   - box select (B then drag a rectangle -> select every point inside it)
 *   - select-all (A) and deselect-all (Alt+A)
 *
 * All results funnel into the shared selection in app-state, so the UV editor
 * updates automatically. We pick points by projecting every vertex to screen
 * space and choosing the closest within a pixel threshold — robust for a
 * THREE.Points cloud where raycasting precision can be fiddly.
 * ============================================================================
 */

import * as THREE from 'three';
import { state, setSelection, addToSelection, toggleSelection, clearSelection } from '../core/app-state.js';
import { leftPaneWidth } from '../core/scene.js';

// How close (in pixels) the cursor must be to a point to hover/click it.
const PICK_RADIUS_PX = 12;

/**
 * Project a single vertex to screen pixel coordinates within the LEFT pane.
 * @param {number} index - Vertex index.
 * @param {THREE.Vector3} scratch - Reusable vector to avoid allocation.
 * @returns {{x:number, y:number, behind:boolean}} Pixel coords + behind-camera flag.
 */
function vertexToScreen(index, scratch) {
  const p = state.model.geometry.attributes.position;
  scratch.set(p.getX(index), p.getY(index), p.getZ(index)).project(state.camera);
  const w = leftPaneWidth();
  const h = window.innerHeight;
  return {
    x: (scratch.x * 0.5 + 0.5) * w,
    y: (-scratch.y * 0.5 + 0.5) * h,
    behind: scratch.z > 1, // clip-space z>1 means behind the camera
  };
}

/**
 * Find the vertex index closest to a screen pixel position, within threshold.
 * @param {number} px - Cursor X in pixels (relative to the 3D canvas).
 * @param {number} py - Cursor Y in pixels.
 * @returns {number} The closest vertex index, or -1 if none within threshold.
 */
export function pickPointAt(px, py) {
  if (!state.model) return -1;
  const count = state.model.geometry.attributes.position.count;
  const scratch = new THREE.Vector3();
  let best = -1;
  let bestDist = PICK_RADIUS_PX;
  for (let i = 0; i < count; i++) {
    const s = vertexToScreen(i, scratch);
    if (s.behind) continue;
    const d = Math.hypot(s.x - px, s.y - py);
    if (d < bestDist) { bestDist = d; best = i; }
  }
  return best;
}

/**
 * Update the hovered point based on the current mouse pixel position.
 * @param {number} px - Cursor X in pixels.
 * @param {number} py - Cursor Y in pixels.
 */
export function updateHover(px, py) {
  if (!state.model) return;
  const idx = pickPointAt(px, py);
  if (idx !== state.hoveredVertex) {
    state.hoveredVertex = idx;
    state.onSelectionChanged(); // recolors points (hover uses same refresh path)
  }
}

/**
 * Handle a left-click selection at a pixel position.
 * @param {number} px - Cursor X in pixels.
 * @param {number} py - Cursor Y in pixels.
 * @param {boolean} additive - True when Shift is held (toggle/add behavior).
 */
export function clickSelect(px, py, additive) {
  if (!state.model) return;
  const idx = pickPointAt(px, py);
  if (idx < 0) {
    // Clicked empty space: clear selection unless adding.
    if (!additive) clearSelection();
    return;
  }
  if (additive) toggleSelection(idx);
  else setSelection([idx]);
}

/** Select every vertex in the model (the A shortcut). */
export function selectAll() {
  if (!state.model) return;
  const count = state.model.geometry.attributes.position.count;
  const all = [];
  for (let i = 0; i < count; i++) all.push(i);
  setSelection(all);
}

/** Deselect everything (the Alt+A shortcut). */
export function deselectAll() { clearSelection(); }

/**
 * Decide whether a vertex is HIDDEN behind the model surface from the camera's
 * point of view. Used to keep box select on the front (camera-facing) side only
 * when X-ray mode is OFF.
 *
 * We cast a ray from the camera toward the vertex (in world space) and test it
 * against the model surface. If the surface is hit measurably CLOSER than the
 * vertex itself, something is in front of it — so the vertex is on the back and
 * should be skipped. A small tolerance (scaled to the model size) prevents the
 * vertex's own front-facing surface from counting as an occluder.
 * @param {THREE.Vector3} worldPos - The vertex position in world space.
 * @param {number} tol - Distance tolerance (model-size dependent).
 * @returns {boolean} True if the vertex is occluded (hidden) from the camera.
 */
function isOccluded(worldPos, tol) {
  const cam = state.camera.position;
  const dir = worldPos.clone().sub(cam);
  const vertexDist = dir.length();
  if (vertexDist <= 1e-6) return false;
  dir.normalize();
  state.raycaster.set(cam, dir);
  state.raycaster.far = vertexDist + tol;
  const hits = state.raycaster.intersectObject(state.model.mesh, false);
  for (const h of hits) {
    // A surface hit clearly nearer than the vertex means the vertex is behind it.
    if (h.distance < vertexDist - tol) return true;
  }
  return false;
}

/**
 * Select every point whose screen position falls inside a pixel rectangle.
 * Called when a box-select drag finishes.
 *
 * By default (X-ray OFF) only points on the surface FACING the camera are
 * selected: points hidden behind the model (e.g. the back of a head) are
 * skipped, so a front-only projection like eyes never wraps onto the far side.
 * Turning X-ray ON (state.xrayEnabled) restores the see-through behavior where
 * every enclosed point on both sides is selected.
 * @param {number} x1 - Rectangle left.
 * @param {number} y1 - Rectangle top.
 * @param {number} x2 - Rectangle right.
 * @param {number} y2 - Rectangle bottom.
 * @param {boolean} additive - True to add to the existing selection.
 */
export function boxSelect(x1, y1, x2, y2, additive) {
  if (!state.model) return;
  const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
  const p = state.model.geometry.attributes.position;
  const count = p.count;
  const scratch = new THREE.Vector3();

  // Tolerance for the occlusion test, scaled to the model so it works at any
  // size. Computed once from the bounding sphere radius (only when X-ray OFF).
  let tol = 0.01;
  if (!state.xrayEnabled) {
    state.model.geometry.computeBoundingSphere();
    const r = state.model.geometry.boundingSphere ? state.model.geometry.boundingSphere.radius : 1;
    tol = Math.max(r * 0.01, 1e-4);
  }

  const worldPos = new THREE.Vector3();
  const inside = [];
  for (let i = 0; i < count; i++) {
    const s = vertexToScreen(i, scratch);
    if (s.behind) continue;
    if (s.x < minX || s.x > maxX || s.y < minY || s.y > maxY) continue;
    // X-ray OFF: drop points hidden behind the surface (back-facing side).
    if (!state.xrayEnabled) {
      worldPos.set(p.getX(i), p.getY(i), p.getZ(i));
      state.model.mesh.localToWorld(worldPos);
      if (isOccluded(worldPos, tol)) continue;
    }
    inside.push(i);
  }
  if (additive) addToSelection(inside);
  else setSelection(inside);
}

