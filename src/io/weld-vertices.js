/**
 * ============================================================================
 * weld-vertices.js — MERGE BY DISTANCE (Blender's "Merge > By Distance")
 * ----------------------------------------------------------------------------
 * Why we need this: imported .glb files often store each triangle corner as a
 * separate vertex, so a cube can have 24-36 loose corners instead of 8 shared
 * ones. If we let the user "grab a point", we want neighbouring faces to move
 * together — which only happens when those corners are ONE shared vertex.
 *
 * Algorithm (avoids O(N^2)):
 *   1. Spatial hash: drop each vertex into a grid cell sized by `epsilon`.
 *   2. Union-Find: union any two vertices within `epsilon` (same/neighbor cell).
 *   3. Collapse each union group to its averaged position -> new vertex list.
 *   4. Remap the index buffer to point at the new merged vertices.
 * ============================================================================
 */

import * as THREE from 'three';

/**
 * Weld vertices that lie within `epsilon` of each other, in place.
 * @param {THREE.BufferGeometry} geometry - Indexed geometry to mutate.
 * @param {number} epsilon - Distance threshold for merging (world units).
 * @returns {THREE.BufferGeometry} The same geometry (mutated).
 */
export function weldVertices(geometry, epsilon = 0.0005) {
  if (!geometry.index) return geometry; // expect an indexed geometry
  const pos = geometry.attributes.position.array;
  const count = geometry.attributes.position.count;
  const index = geometry.index.array;
  if (count < 2) return geometry;

  // --- 1. Spatial hash buckets keyed by integer cell coordinates ---------
  const cell = Math.max(epsilon, 1e-6);
  const inv = 1 / cell;
  const buckets = new Map();
  const keyOf = (x, y, z) =>
    `${Math.floor(x * inv)},${Math.floor(y * inv)},${Math.floor(z * inv)}`;

  for (let v = 0; v < count; v++) {
    const k = keyOf(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(v);
  }

  // --- 2. Union-Find structure -------------------------------------------
  const parent = new Array(count);
  for (let i = 0; i < count; i++) parent[i] = i;
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };

  const epsSq = epsilon * epsilon;
  const within = (a, b) => {
    const dx = pos[a * 3] - pos[b * 3];
    const dy = pos[a * 3 + 1] - pos[b * 3 + 1];
    const dz = pos[a * 3 + 2] - pos[b * 3 + 2];
    return dx * dx + dy * dy + dz * dz <= epsSq;
  };

  // Compare each vertex against others in its cell + the 26 neighbour cells.
  for (const [key, verts] of buckets) {
    const [cx, cy, cz] = key.split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const neighbours = buckets.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!neighbours) continue;
          for (const a of verts) {
            for (const b of neighbours) {
              if (a < b && within(a, b)) union(a, b);
            }
          }
        }
      }
    }
  }

  // --- 3. Build merged vertex list (averaged positions per group) --------
  const groups = new Map(); // root -> { sx, sy, sz, n, newIndex }
  const remap = new Array(count);
  let next = 0;
  for (let v = 0; v < count; v++) {
    const root = find(v);
    let g = groups.get(root);
    if (!g) { g = { sx: 0, sy: 0, sz: 0, n: 0, newIndex: next++ }; groups.set(root, g); }
    g.sx += pos[v * 3]; g.sy += pos[v * 3 + 1]; g.sz += pos[v * 3 + 2]; g.n++;
    remap[v] = g.newIndex;
  }

  const newPos = new Float32Array(groups.size * 3);
  for (const g of groups.values()) {
    newPos[g.newIndex * 3] = g.sx / g.n;
    newPos[g.newIndex * 3 + 1] = g.sy / g.n;
    newPos[g.newIndex * 3 + 2] = g.sz / g.n;
  }

  // --- 4. Remap the index buffer to the merged vertices ------------------
  const newIndex = new Uint32Array(index.length);
  for (let i = 0; i < index.length; i++) newIndex[i] = remap[index[i]];

  geometry.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
  geometry.setIndex(new THREE.BufferAttribute(newIndex, 1));
  geometry.deleteAttribute('normal'); // recomputed by the caller afterward
  geometry.deleteAttribute('uv');      // UVs are (re)created by projection

  console.log(`[weld-vertices] ${count} -> ${groups.size} vertices (epsilon=${epsilon}).`);
  return geometry;
}
