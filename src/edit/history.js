/**
 * ============================================================================
 * history.js — UNDO / REDO (snapshot-based) FOR GEOMETRY + UV EDITS
 * ----------------------------------------------------------------------------
 * A deliberately simple, robust history: before any mutating operation we
 * snapshot the model's position + UV buffers; committing pushes that PRE-state
 * onto the undo stack. Ctrl+Z restores the most recent pre-state (saving the
 * current state for redo); Ctrl+Shift+Z / Ctrl+Y replays it.
 *
 * USAGE PATTERN (begin -> mutate -> commit/discard):
 *   begin();              // capture the current buffers as a pending snapshot
 *   ...mutate position/uv...
 *   commit();             // push the pending snapshot (PRE-state) to undo
 *   // or discard();      // if the operation was cancelled / changed nothing
 *
 * Snapshots are plain Float32Array copies. We cap the stack so big meshes with
 * many edits don't grow memory without bound.
 * ============================================================================
 */

import * as THREE from 'three';
import { state, hasModel } from '../core/app-state.js';
import { commitPositions } from '../mesh/mesh-sync.js';
import { rebuildPointCloud } from '../mesh/editable-points.js';
import {
  getProjectedFacesArray,
  setProjectedFaces,
  rebuildFaceGroups,
} from '../mesh/face-groups.js';




const MAX_STEPS = 30;   // how many undo levels we keep
const undoStack = [];   // array of PRE-state snapshots (oldest first)
const redoStack = [];   // array of snapshots to replay forward
let pending = null;     // snapshot captured at begin(), pushed at commit()

/**
 * Snapshot the current geometry buffers into a plain object. Captures the
 * vertex positions + UVs, plus the INDEX buffer and WELD GROUPS so that a UV
 * seam split (which appends vertices + remaps indices) is fully undoable.
 * @returns {{pos:Float32Array, uv:(Float32Array|null), index:(Uint32Array|null),
 *            groups:(Int32Array|null), faces:number[]}|null}
 */
function snapshot() {
  if (!hasModel()) return null;
  const geo = state.model.geometry;
  const pos = Float32Array.from(geo.attributes.position.array);
  const uv = geo.attributes.uv ? Float32Array.from(geo.attributes.uv.array) : null;
  const index = geo.index ? Uint32Array.from(geo.index.array) : null;
  const groups = state.weldGroups ? Int32Array.from(state.weldGroups) : null;
  const faces = getProjectedFacesArray(); // which triangles were textured
  return { pos, uv, index, groups, faces };
}

/** Drop any selected vertices that no longer exist after a vertex-count change. */
function pruneSelection(count) {
  const stale = [];
  for (const i of state.selectedVertices) if (i >= count) stale.push(i);
  if (stale.length === 0) return;
  for (const i of stale) state.selectedVertices.delete(i);
  state.onSelectionChanged();
}

/**
 * Restore a snapshot into the live geometry, then refresh everything that
 * depends on positions (normals, wireframe) and UVs (texture, UV canvas). When
 * the snapshot's vertex count differs from the live geometry (a UV-seam split
 * was undone/redone), the per-vertex attributes + index are recreated and the
 * point cloud is rebuilt to match.
 * @param {object} snap - Snapshot to apply.
 */
function apply(snap) {
  if (!snap || !hasModel()) return;
  const geo = state.model.geometry;
  const curCount = geo.attributes.position.count;
  const snapCount = snap.pos.length / 3;

  if (snapCount !== curCount) {
    // --- Vertex count changed: recreate attributes + index wholesale ------
    geo.setAttribute('position', new THREE.BufferAttribute(snap.pos.slice(), 3));
    if (snap.uv) geo.setAttribute('uv', new THREE.BufferAttribute(snap.uv.slice(), 2));
    else geo.deleteAttribute('uv');
    if (snap.index && geo.index) geo.index.array.set(snap.index);
    if (geo.index) geo.index.needsUpdate = true;
    state.weldGroups = snap.groups ? Int32Array.from(snap.groups) : null;
    pruneSelection(snapCount);
    rebuildPointCloud();   // re-point shared buffer + grow colors + wireframe
    commitPositions(true); // re-upload + recompute normals at the new size
  } else {
    // --- Same vertex count: fast in-place restore -------------------------
    geo.attributes.position.array.set(snap.pos);
    commitPositions(true); // re-upload, recompute normals + wireframe, notify 3D
    if (snap.uv) {
      if (!geo.attributes.uv || geo.attributes.uv.array.length !== snap.uv.length) {
        geo.setAttribute('uv', new THREE.BufferAttribute(snap.uv.slice(), 2));
      } else {
        geo.attributes.uv.array.set(snap.uv);
      }
      geo.attributes.uv.needsUpdate = true;
    }
    if (snap.index && geo.index) {
      geo.index.array.set(snap.index);
      geo.index.needsUpdate = true;
    }
    if (snap.groups) state.weldGroups = Int32Array.from(snap.groups);
  }

  // --- Restore which faces were projected, then rebuild material groups --
  if (snap.faces) {
    setProjectedFaces(snap.faces);
    rebuildFaceGroups();
  }
  state.onUvChanged(); // re-bind texture + redraw the UV editor
}




/** Capture the current buffers as a pending snapshot (call before mutating). */
export function begin() {
  if (pending) return;        // a begin is already open; keep the earliest state
  pending = snapshot();
}

/** Commit the pending snapshot onto the undo stack (clears the redo stack). */
export function commit() {
  if (!pending) return;
  undoStack.push(pending);
  if (undoStack.length > MAX_STEPS) undoStack.shift();
  redoStack.length = 0;       // a new edit invalidates the redo history
  pending = null;
}

/** Throw away the pending snapshot (operation was cancelled / no-op). */
export function discard() { pending = null; }

/** Undo the last committed operation. */
export function undo() {
  if (undoStack.length === 0) return;
  const cur = snapshot();
  if (cur) redoStack.push(cur);
  apply(undoStack.pop());
}

/** Redo the most recently undone operation. */
export function redo() {
  if (redoStack.length === 0) return;
  const cur = snapshot();
  if (cur) undoStack.push(cur);
  apply(redoStack.pop());
}
