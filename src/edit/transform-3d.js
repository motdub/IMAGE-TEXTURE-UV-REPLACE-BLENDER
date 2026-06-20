/**
 * ============================================================================
 * transform-3d.js — GRAB / ROTATE / SCALE SELECTED POINTS (Blender G/R/S)
 * ----------------------------------------------------------------------------
 * Implements modal transforms exactly like Blender's edit mode:
 *   - Press G/R/S to START a transform on the current selection.
 *   - Move the mouse to preview the transform live.
 *   - Press X/Y/Z to constrain to a world axis (toggle).
 *   - LEFT click (or Enter) CONFIRMS; ESC / right click CANCELS (restores).
 *
 * GRAB:   moves points across the screen-aligned plane through the centroid.
 * ROTATE: spins points around the camera's view direction through the centroid.
 * SCALE:  scales points away from / toward the centroid.
 *
 * We snapshot the starting positions so a cancel can perfectly restore them.
 * ============================================================================
 */

import * as THREE from 'three';
import { state, weldMembersOf } from '../core/app-state.js';
import { getVertex, setVertex, commitPositions, centroidOf } from '../mesh/mesh-sync.js';
import { begin, commit, discard } from './history.js';



// Snapshot of { index, start:Vector3 } for every selected vertex at G/R/S start.
let snapshot = [];
let pivot = new THREE.Vector3();        // centroid of the selection at start
const startMouse = new THREE.Vector2(); // mouse NDC when the transform began

/** True while a grab/rotate/scale transform is mid-flight. */
export function isTransforming() {
  return state.activeTool === 'grab' || state.activeTool === 'rotate' || state.activeTool === 'scale';
}

/**
 * Begin a transform on the current selection.
 * @param {'grab'|'rotate'|'scale'} tool - Which transform to start.
 */
export function startTransform(tool) {
  if (!state.model || state.selectedVertices.size === 0) return;
  state.activeTool = tool;
  state.axisLock = null;
  startMouse.copy(state.mouseNDC);
  pivot = centroidOf(state.selectedVertices);

  // Snapshot the whole buffer for undo BEFORE we start moving anything.
  begin();

  // Record the starting position of every vertex we will move. We expand the
  // selection to include coincident weld-group members (UV-seam duplicates),
  // so a split seam still moves as one piece and the surface never tears.
  snapshot = [];
  for (const i of weldMembersOf(state.selectedVertices)) {
    snapshot.push({ index: i, start: getVertex(i) });
  }
  state.onStatusChanged();

}

/**
 * Toggle an axis constraint during an active transform. Pressing the same axis
 * again removes the constraint (free movement).
 * @param {'x'|'y'|'z'} axis - The axis to lock to.
 */
export function setAxisLock(axis) {
  if (!isTransforming()) return;
  state.axisLock = state.axisLock === axis ? null : axis;
  applyTransform(); // re-evaluate with the new constraint
  state.onStatusChanged();
}

/**
 * Re-evaluate the active transform from the current mouse position. Called on
 * every mouse move while transforming. Dispatches to the correct math below.
 */
export function applyTransform() {
  if (!isTransforming()) return;
  if (state.activeTool === 'grab') applyGrab();
  else if (state.activeTool === 'rotate') applyRotate();
  else if (state.activeTool === 'scale') applyScale();
  commitPositions();
}

/**
 * GRAB: translate the selection by the mouse delta projected onto a plane that
 * faces the camera and passes through the pivot. Honors any axis lock.
 */
function applyGrab() {
  const delta = mouseDeltaOnViewPlane();
  if (state.axisLock === 'x') delta.set(delta.x, 0, 0);
  if (state.axisLock === 'y') delta.set(0, delta.y, 0);
  if (state.axisLock === 'z') delta.set(0, 0, delta.z);
  const tmp = new THREE.Vector3();
  for (const s of snapshot) setVertex(s.index, tmp.copy(s.start).add(delta));
}

/**
 * ROTATE: rotate the selection about the camera view direction (or the locked
 * axis) through the pivot. Angle is driven by horizontal mouse movement.
 */
function applyRotate() {
  const angle = (state.mouseNDC.x - startMouse.x) * Math.PI * 2;
  const axis = new THREE.Vector3();
  if (state.axisLock === 'x') axis.set(1, 0, 0);
  else if (state.axisLock === 'y') axis.set(0, 1, 0);
  else if (state.axisLock === 'z') axis.set(0, 0, 1);
  else state.camera.getWorldDirection(axis); // default: spin around the view axis
  const q = new THREE.Quaternion().setFromAxisAngle(axis.normalize(), angle);
  const tmp = new THREE.Vector3();
  for (const s of snapshot) {
    tmp.copy(s.start).sub(pivot).applyQuaternion(q).add(pivot);
    setVertex(s.index, tmp);
  }
}

/**
 * SCALE: scale the selection toward/away from the pivot. Horizontal mouse
 * movement controls the factor; an axis lock scales only along that axis.
 */
function applyScale() {
  const factor = Math.max(0.01, 1 + (state.mouseNDC.x - startMouse.x) * 3);
  const tmp = new THREE.Vector3();
  for (const s of snapshot) {
    tmp.copy(s.start).sub(pivot);
    if (state.axisLock === 'x') tmp.x *= factor;
    else if (state.axisLock === 'y') tmp.y *= factor;
    else if (state.axisLock === 'z') tmp.z *= factor;
    else tmp.multiplyScalar(factor);
    setVertex(s.index, tmp.add(pivot));
  }
}

/**
 * Project the mouse movement (start -> now) onto a world plane that faces the
 * camera through the pivot, giving an intuitive screen-space drag in 3D.
 * @returns {THREE.Vector3} The world-space translation since the drag started.
 */
function mouseDeltaOnViewPlane() {
  const normal = new THREE.Vector3();
  state.camera.getWorldDirection(normal).negate();
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, pivot);
  const a = ndcToPlane(startMouse, plane);
  const b = ndcToPlane(state.mouseNDC, plane);
  return (a && b) ? b.sub(a) : new THREE.Vector3();
}

/**
 * Intersect a ray through an NDC mouse point with a plane.
 * @param {THREE.Vector2} ndc - Mouse in normalized device coordinates.
 * @param {THREE.Plane} plane - Target plane.
 * @returns {THREE.Vector3|null} Intersection point, or null if parallel.
 */
function ndcToPlane(ndc, plane) {
  const p = new THREE.Vector3(ndc.x, ndc.y, 0.5).unproject(state.camera);
  const dir = p.sub(state.camera.position).normalize();
  const out = new THREE.Vector3();
  const line = new THREE.Line3(state.camera.position.clone(), state.camera.position.clone().add(dir.multiplyScalar(1000)));
  return plane.intersectLine(line, out) ? out : null;
}

/** Confirm the transform: keep current positions, push undo, return to idle. */
export function confirmTransform() {
  if (!isTransforming()) return;
  commit(); // bank the pre-transform snapshot onto the undo stack
  state.activeTool = 'idle';
  state.axisLock = null;
  snapshot = [];
  commitPositions();
  state.onStatusChanged();
}

/** Cancel the transform: restore the snapshot positions, return to idle. */
export function cancelTransform() {
  if (!isTransforming()) return;
  for (const s of snapshot) setVertex(s.index, s.start);
  discard(); // the operation made no net change; drop the pending undo snapshot
  state.activeTool = 'idle';
  state.axisLock = null;
  snapshot = [];
  commitPositions();
  state.onStatusChanged();
}

