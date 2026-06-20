/**
 * ============================================================================
 * scene.js — THREE.js SCENE / RENDERER / LIGHTS / GRID for the LEFT pane
 * ----------------------------------------------------------------------------
 * Responsible ONLY for creating the 3D environment and running the render loop.
 * It writes the created objects into the shared `state` so other modules can
 * use them. The render loop is intentionally minimal: it just draws the scene.
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from './app-state.js';

/**
 * Build the renderer, scene, camera, lights and helper grid, then store them
 * on the shared state. Must be called once at startup before anything else.
 */
export function initScene() {
  // --- Scene + background ------------------------------------------------
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a1a2e);

  // Floor grid + colored origin axes give the user spatial reference.
  scene.add(new THREE.GridHelper(20, 20, 0x446688, 0x223344));
  scene.add(buildAxisLines());

  // --- Camera ------------------------------------------------------------
  // The left pane is half the window width, so aspect uses innerWidth / 2.
  const w = leftPaneWidth();
  const h = window.innerHeight;
  const camera = new THREE.PerspectiveCamera(60, w / Math.max(h, 1), 0.1, 500);
  camera.position.set(6, 5, 8);
  camera.lookAt(0, 0, 0);

  // --- Renderer ----------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(w, h);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  document.getElementById('canvas-container').appendChild(renderer.domElement);

  // --- Lights ------------------------------------------------------------
  scene.add(new THREE.AmbientLight(0xffffff, 0.8));
  const dir = new THREE.DirectionalLight(0xffffff, 1.0);
  dir.position.set(5, 12, 8);
  scene.add(dir);
  scene.add(new THREE.HemisphereLight(0x88aacc, 0x444444, 0.5));

  // --- Store everything on the shared state ------------------------------
  state.scene = scene;
  state.camera = camera;
  state.renderer = renderer;
  state.clock = new THREE.Clock();

  // Keep the renderer sized correctly when the window changes.
  window.addEventListener('resize', onResize);

  console.log('[scene] Initialized renderer, camera, lights, grid.');
}

/**
 * Start the continuous render loop. Call once after initScene().
 * We keep this dead-simple — just render. All interactivity is event-driven.
 */
export function startRenderLoop() {
  function tick() {
    requestAnimationFrame(tick);
    state.renderer.render(state.scene, state.camera);
  }
  tick();
}

/**
 * Build red (X) and blue (Z) origin lines so the user can orient themselves.
 * @returns {THREE.Group} A group containing two colored lines.
 */
function buildAxisLines() {
  const group = new THREE.Group();
  const xMat = new THREE.LineBasicMaterial({ color: 0xff4444 });
  const zMat = new THREE.LineBasicMaterial({ color: 0x4444ff });
  const xGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-10, 0, 0), new THREE.Vector3(10, 0, 0),
  ]);
  const zGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, -10), new THREE.Vector3(0, 0, 10),
  ]);
  group.add(new THREE.Line(xGeo, xMat));
  group.add(new THREE.Line(zGeo, zMat));
  return group;
}

/** The pixel width of the 3D pane (half the window, matching the CSS grid). */
export function leftPaneWidth() {
  return window.innerWidth / 2;
}

/** Resize handler keeps the renderer + camera aspect correct on the left half. */
function onResize() {
  const w = leftPaneWidth();
  const h = window.innerHeight;
  state.camera.aspect = w / Math.max(h, 1);
  state.camera.updateProjectionMatrix();
  state.renderer.setSize(w, h);
}
