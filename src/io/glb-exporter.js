/**
 * ============================================================================
 * glb-exporter.js — EXPORT THE EDITED MODEL (with baked UVs) AS .glb
 * ----------------------------------------------------------------------------
 * Takes the live, edited geometry from state.model and writes it back out as a
 * binary .glb the user can download. The projected .png texture is included on
 * the material so the UVs + image travel together. This lets the user round-
 * trip: import -> edit points -> project image -> export.
 * ============================================================================
 */

import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { state, hasModel } from '../core/app-state.js';

/**
 * Serialize the current model to a .glb file and trigger a browser download.
 * Safe to call with no model loaded (logs a warning and returns).
 */
export async function exportGlb() {
  if (!hasModel()) {
    alert('Import a .glb first — there is nothing to export yet.');
    return;
  }

  // Build a throwaway scene containing a clone of the edited geometry so we do
  // not disturb the live editing mesh while the exporter walks the tree.
  const exportScene = new THREE.Scene();
  const geometry = state.model.geometry.clone();
  geometry.computeVertexNormals();

  // Reuse the projected texture if one exists; otherwise a plain material.
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    roughness: 0.6,
    metalness: 0.1,
    map: state.texture || null,
  });

  exportScene.add(new THREE.Mesh(geometry, material));

  // GLTFExporter.parse is callback based; wrap it so callers can await.
  await new Promise((resolve, reject) => {
    new GLTFExporter().parse(
      exportScene,
      (result) => {
        // `result` is an ArrayBuffer because binary:true is set below.
        const blob = new Blob([result], { type: 'application/octet-stream' });
        triggerDownload(blob, 'model.glb');
        geometry.dispose();
        material.dispose();
        console.log('[glb-exporter] Exported model.glb');
        resolve();
      },
      (err) => { console.error('[glb-exporter] Export failed:', err); reject(err); },
      { binary: true },
    );
  });
}

/**
 * Create a temporary <a> element to download a Blob, then clean it up.
 * @param {Blob} blob - The file contents.
 * @param {string} filename - Suggested download name.
 */
function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
