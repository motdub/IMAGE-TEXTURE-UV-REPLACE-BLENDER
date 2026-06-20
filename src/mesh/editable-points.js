/**
 * ============================================================================
 * editable-points.js — TURN GEOMETRY INTO EDITABLE "POINTS" IN THE 3D VIEW
 * ----------------------------------------------------------------------------
 * Given a prepared BufferGeometry (from glb-loader), this builds the visual
 * representation the user interacts with on the LEFT pane:
 *   - `mesh`       : the shaded surface (so the model is recognizable + texturable)
 *   - `wireframe`  : faint edges overlaid so topology is visible
 *   - `pointCloud` : a THREE.Points object — ONE point per vertex. These are the
 *                    editable "points". We color them per-vertex (white = idle,
 *                    yellow = hover, red = selected) and move them by editing the
 *                    points' own position buffer in lockstep with the mesh.
 *
 * The result object is stored on state.model and disposed/replaced on re-import.
 * ============================================================================
 */

import * as THREE from 'three';
import { state, initWeldGroups } from '../core/app-state.js';
import { resetProjectedFaces, rebuildFaceGroups } from './face-groups.js';



// Per-vertex point colors (RGB 0..1). Kept as constants for clarity.
const COLOR_IDLE = new THREE.Color(0xffffff);
const COLOR_HOVER = new THREE.Color(0xffff00);
const COLOR_SELECTED = new THREE.Color(0xff3300);

/**
 * Build the mesh + wireframe + editable point cloud from a geometry and add
 * them to the scene. Returns a model record stored on state.model.
 * @param {THREE.BufferGeometry} geometry - Prepared, welded, indexed geometry.
 * @returns {{mesh:THREE.Mesh, wireframe:THREE.LineSegments, pointCloud:THREE.Points, geometry:THREE.BufferGeometry, vertexCount:number, triCount:number}}
 */
export function buildEditablePoints(geometry) {
  // Remove any previously loaded model first.
  disposeModel();

  geometry.computeVertexNormals();
  resetProjectedFaces(); // a fresh model has nothing projected yet
  initWeldGroups(geometry.attributes.position.count); // no UV seams yet


  // --- Shaded surface mesh (TWO materials) ------------------------------
  // material[0] = plain blue look for un-projected faces.
  // material[1] = textured look (its .map is set later by texture-project.js)
  //               so only faces in a "projected" geometry group show the .png.
  const plainMat = new THREE.MeshStandardMaterial({
    color: 0x3a6ea5,
    side: THREE.DoubleSide,
    roughness: 0.65,
    metalness: 0.1,
    transparent: true,
    opacity: 0.85,
  });
  const texturedMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    roughness: 0.85,
    metalness: 0.0,
    transparent: true,
    opacity: 1.0,
    alphaTest: 0.01, // skip fully-transparent .png texels so the mesh shows through
  });
  const mesh = new THREE.Mesh(geometry, [plainMat, texturedMat]);
  mesh.name = 'editable_mesh';
  // Start with every face on material[0] (plain). Projection moves faces to [1].
  rebuildFaceGroups();


  // --- Faint wireframe overlay ------------------------------------------
  const wireframe = new THREE.LineSegments(
    new THREE.WireframeGeometry(geometry),
    new THREE.LineBasicMaterial({ color: 0x88aacc, transparent: true, opacity: 0.35 }),
  );
  wireframe.name = 'editable_wireframe';

  // --- Editable point cloud (one point per vertex) ----------------------
  // We give the Points its OWN geometry that SHARES the mesh's position buffer,
  // so moving the mesh vertices also moves the points (and vice-versa) for free.
  const pointGeo = new THREE.BufferGeometry();
  pointGeo.setAttribute('position', geometry.attributes.position); // shared ref
  const colors = new Float32Array(geometry.attributes.position.count * 3);
  pointGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const pointMat = new THREE.PointsMaterial({
    size: 0.16,
    vertexColors: true,
    sizeAttenuation: true,
    depthTest: false, // always visible on top so points are easy to grab
  });
  const pointCloud = new THREE.Points(pointGeo, pointMat);
  pointCloud.name = 'editable_points';
  pointCloud.renderOrder = 999; // draw last so points sit above the surface

  state.scene.add(mesh, wireframe, pointCloud);

  const model = {
    mesh,
    wireframe,
    pointCloud,
    geometry,
    vertexCount: geometry.attributes.position.count,
    triCount: geometry.index ? geometry.index.count / 3 : 0,
  };
  state.model = model;

  // Paint initial idle colors for every point.
  refreshPointColors();
  return model;
}

/**
 * Recolor every point based on the shared selection + hover state.
 * Call this whenever selection or hover changes. Cheap: a single buffer write.
 */
export function refreshPointColors() {
  if (!state.model) return;
  const colorAttr = state.model.pointCloud.geometry.attributes.color;
  const count = colorAttr.count;
  for (let i = 0; i < count; i++) {
    let c = COLOR_IDLE;
    if (state.selectedVertices.has(i)) c = COLOR_SELECTED;
    else if (state.hoveredVertex === i) c = COLOR_HOVER;
    colorAttr.setXYZ(i, c.r, c.g, c.b);
  }
  colorAttr.needsUpdate = true;
}

/**
 * Re-sync the point cloud after the geometry's VERTEX COUNT changed (e.g. a UV
 * seam split in mesh/uv-islands.js appended vertices). The point cloud shares
 * the mesh's position buffer by reference, so when that buffer is replaced we
 * must re-point it and grow the per-point color buffer to match. Also refreshes
 * the wireframe + point colors.
 */
export function rebuildPointCloud() {
  if (!state.model) return;
  const geo = state.model.geometry;
  const pc = state.model.pointCloud;
  // Re-share the (possibly new) position buffer so points track the surface.
  pc.geometry.setAttribute('position', geo.attributes.position);
  // Grow the color buffer to the new vertex count.
  const count = geo.attributes.position.count;
  pc.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  pc.geometry.computeBoundingSphere();
  state.model.vertexCount = count;
  state.model.triCount = geo.index ? geo.index.count / 3 : 0;
  refreshWireframe();
  refreshPointColors();
}

/**
 * After the shared position buffer changes (a 3D point move), refresh the
 * wireframe overlay so its edges follow the moved vertices.
 */
export function refreshWireframe() {

  if (!state.model) return;
  const old = state.model.wireframe;
  const fresh = new THREE.WireframeGeometry(state.model.geometry);
  old.geometry.dispose();
  old.geometry = fresh;
}

/**
 * Dispose and detach the current model (geometry, materials, scene objects).
 * Used before loading a new .glb to avoid leaks.
 */
export function disposeModel() {
  const m = state.model;
  if (!m) return;
  [m.mesh, m.wireframe, m.pointCloud].forEach((obj) => {
    if (!obj) return;
    state.scene.remove(obj);
    if (obj.geometry) obj.geometry.dispose();
    // Material may be a single material OR an array (the mesh uses two).
    if (Array.isArray(obj.material)) obj.material.forEach((mt) => mt.dispose());
    else if (obj.material) obj.material.dispose();
  });

  state.model = null;
}
