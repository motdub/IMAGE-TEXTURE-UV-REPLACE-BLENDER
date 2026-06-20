/**
 * ============================================================================
 * texture-project.js — APPLY THE CHOSEN .png TO THE MESH USING ITS UVs
 * ----------------------------------------------------------------------------
 * The mesh carries a TWO-material array (see editable-points.js):
 *   material[0] = plain blue shaded look (un-projected faces)
 *   material[1] = the TEXTURED look — this is the one we wire the image onto.
 *
 * Geometry groups (see mesh/face-groups.js) decide WHICH faces use material[1],
 * so only the triangles the user has projected ever show the .png. Here we just
 * (re)bind state.texture onto that textured material and force a refresh.
 *
 * It is intentionally tiny and idempotent: call it any time UVs or the chosen
 * image change. The THREE.Texture itself is created once in io/png-loader.js.
 * ============================================================================
 */

import * as THREE from 'three';
import { state, hasModel } from '../core/app-state.js';

/** Get the textured material (material[1]) off the mesh, or null. */
function texturedMaterial() {
  if (!hasModel()) return null;
  const mat = state.model.mesh.material;
  return Array.isArray(mat) ? mat[1] : mat;
}

/**
 * Bind state.texture onto the mesh's TEXTURED material so projected faces show
 * the image. Safe to call repeatedly; no-ops gracefully without a model.
 */
export function applyTextureToMesh() {
  const mat = texturedMaterial();
  if (!mat) return;

  if (state.texture) {
    // Enable alpha blending so TRANSPARENT regions of the .png let you see
    // through the mesh (alphaTest skips fully-transparent fragments so they
    // don't fight the depth buffer / cause sorting glitches).
    mat.map = state.texture;
    mat.color = new THREE.Color(0xffffff);
    mat.transparent = true;
    mat.opacity = 1.0;
    mat.alphaTest = 0.01;
    mat.side = THREE.DoubleSide;
  } else {
    // No image chosen yet: projected faces show a neutral white until one loads.
    mat.map = null;
    mat.color = new THREE.Color(0xffffff);
  }
  mat.needsUpdate = true; // force the shader to rebind the texture sampler
}

/**
 * Detach any texture from the textured material. Used if the user clears the
 * image. Faces stay in their groups but render blank until a new image loads.
 */
export function clearTextureFromMesh() {
  const mat = texturedMaterial();
  if (!mat) return;
  mat.map = null;
  mat.color = new THREE.Color(0xffffff);
  mat.needsUpdate = true;
}
