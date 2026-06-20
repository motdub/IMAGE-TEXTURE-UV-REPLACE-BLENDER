/**
 * ============================================================================
 * glb-loader.js — IMPORT a .glb FILE AND PREPARE IT FOR POINT EDITING
 * ----------------------------------------------------------------------------
 * Pipeline performed here:
 *   1. Parse the .glb with Three's GLTFLoader.
 *   2. Merge every mesh found into ONE indexed BufferGeometry (positions baked
 *      into world space). A single geometry keeps vertex indexing simple — each
 *      editable "point" is just one vertex index.
 *   3. Auto-center + uniformly scale the model to a friendly size (~8 units).
 *   4. Weld coincident vertices ("merge by distance") so shared corners move
 *      together when the user grabs a point — exactly like Blender edit mode.
 *
 * The actual welding math lives in weld-vertices.js to keep this file short.
 * Returns a plain object describing the prepared geometry.
 * ============================================================================
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { weldVertices } from './weld-vertices.js';

/**
 * Load a .glb File and return a single, welded, centered BufferGeometry.
 * @param {File} file - The .glb file chosen by the user.
 * @returns {Promise<{geometry: THREE.BufferGeometry, vertexCount:number, triCount:number}>}
 */
export function loadGlb(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No file provided.'));
    const url = URL.createObjectURL(file);
    const loader = new GLTFLoader();

    loader.load(
      url,
      (gltf) => {
        URL.revokeObjectURL(url);
        try {
          const geometry = buildGeometry(gltf);
          centerAndScale(geometry, 8);
          weldVertices(geometry, 0.0005); // merge near-identical corners
          geometry.computeVertexNormals();
          const vertexCount = geometry.attributes.position.count;
          const triCount = geometry.index ? geometry.index.count / 3 : 0;
          console.log(`[glb-loader] Loaded "${file.name}" -> ${vertexCount} verts, ${triCount} tris.`);
          resolve({ geometry, vertexCount, triCount });
        } catch (err) {
          reject(err);
        }
      },
      undefined,
      (err) => { URL.revokeObjectURL(url); reject(err); },
    );
  });
}

/**
 * Walk the loaded GLTF scene, bake each mesh's world transform into its
 * vertices, then concatenate all meshes into ONE indexed geometry.
 * @param {object} gltf - The parsed GLTF result from GLTFLoader.
 * @returns {THREE.BufferGeometry} A single combined, indexed geometry.
 */
function buildGeometry(gltf) {
  const positions = [];
  const indices = [];
  let vertexOffset = 0;

  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((child) => {
    if (!child.isMesh) return;

    // Clone so we never mutate loader-owned data, then bake world transform.
    const geo = child.geometry.clone();
    child.updateWorldMatrix(true, false);
    geo.applyMatrix4(child.matrixWorld);

    const pos = geo.attributes.position;
    // Append this mesh's vertex positions.
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    // Append indices, offset so they point at the right place in the combined buffer.
    if (geo.index) {
      const idx = geo.index.array;
      for (let i = 0; i < idx.length; i++) indices.push(idx[i] + vertexOffset);
    } else {
      // Non-indexed: every 3 sequential vertices form one triangle.
      for (let i = 0; i < pos.count; i++) indices.push(i + vertexOffset);
    }
    vertexOffset += pos.count;
    geo.dispose();
  });

  if (positions.length === 0) {
    throw new Error('No mesh geometry found in the .glb file.');
  }

  const combined = new THREE.BufferGeometry();
  combined.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  combined.setIndex(indices);
  return combined;
}

/**
 * Translate the geometry so its bounding-box center is at the origin, then
 * scale uniformly so its largest dimension equals `targetSize` units.
 * @param {THREE.BufferGeometry} geometry - Geometry to mutate in place.
 * @param {number} targetSize - Desired maximum bounding-box dimension.
 */
function centerAndScale(geometry, targetSize) {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const center = new THREE.Vector3();
  box.getCenter(center);
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 1e-6);
  const scale = targetSize / maxDim;

  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(
      i,
      (pos.getX(i) - center.x) * scale,
      (pos.getY(i) - center.y) * scale,
      (pos.getZ(i) - center.z) * scale,
    );
  }
  pos.needsUpdate = true;
  geometry.computeBoundingBox();
}
