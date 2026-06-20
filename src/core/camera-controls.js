/**
 * ============================================================================
 * camera-controls.js — ORBIT / PAN / ZOOM for the 3D viewport
 * ----------------------------------------------------------------------------
 * Blender-style navigation using the MIDDLE mouse button:
 *   - Middle-drag         => orbit around the target point
 *   - Shift + Middle-drag => pan (slide the target + camera sideways/up)
 *   - Mouse wheel         => dolly zoom (move closer/further)
 *
 * The camera is driven by spherical coordinates (theta, phi, radius) around a
 * `target` point. This keeps orbiting numerically stable and easy to reason
 * about. Left-button interactions are handled elsewhere (selection/transform).
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from './app-state.js';

// Spherical orbit parameters around `target`.
let theta = Math.PI / 4;   // vertical angle (polar), clamped away from poles
let phi = Math.PI / 4;     // horizontal angle (azimuth)
let radius = 12;           // distance from target
const target = new THREE.Vector3(0, 0, 0);

// Drag bookkeeping.
let orbiting = false;
let panning = false;
const prev = new THREE.Vector2();

/**
 * Attach mouse listeners to the renderer canvas for camera navigation.
 * Returns nothing; wires up internal handlers and applies the initial pose.
 */
export function initCameraControls() {
  const canvas = state.renderer.domElement;

  // Middle button starts orbit (or pan with Shift). We only act on button 1.
  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 1) return; // 1 = middle mouse button
    e.preventDefault();
    if (e.shiftKey) panning = true;
    else orbiting = true;
    prev.set(e.clientX, e.clientY);
  });

  // Movement updates orbit angles or pans the target.
  window.addEventListener('mousemove', (e) => {
    if (!orbiting && !panning) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.set(e.clientX, e.clientY);
    if (orbiting) orbit(dx, dy);
    else if (panning) pan(dx, dy);
  });

  // Releasing the middle button ends navigation.
  window.addEventListener('mouseup', (e) => {
    if (e.button === 1) { orbiting = false; panning = false; }
  });

  // Wheel = zoom. passive:false lets us preventDefault to stop page scroll.
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    radius = clamp(radius + (e.deltaY > 0 ? 0.6 : -0.6), 1, 80);
    applyCamera();
  }, { passive: false });

  applyCamera();
}

/**
 * Rotate the camera around the target based on pixel mouse deltas.
 * @param {number} dx - Horizontal mouse movement in pixels.
 * @param {number} dy - Vertical mouse movement in pixels.
 */
function orbit(dx, dy) {
  phi -= dx * 0.008;
  // Clamp polar angle so we never flip over the poles (gimbal-style lock).
  theta = clamp(theta - dy * 0.008, 0.05, Math.PI - 0.05);
  applyCamera();
}

/**
 * Slide the target (and therefore the camera) across the view plane.
 * @param {number} dx - Horizontal mouse movement in pixels.
 * @param {number} dy - Vertical mouse movement in pixels.
 */
function pan(dx, dy) {
  // Build camera-aligned right/up vectors from its world matrix columns.
  const right = new THREE.Vector3().setFromMatrixColumn(state.camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(state.camera.matrixWorld, 1);
  const speed = radius * 0.0015; // pan faster when zoomed out
  target.addScaledVector(right, -dx * speed);
  target.addScaledVector(up, dy * speed);
  applyCamera();
}

/**
 * Recompute the camera world position from (theta, phi, radius, target) and
 * point it at the target. Called after any navigation change.
 */
function applyCamera() {
  const cam = state.camera;
  cam.position.set(
    target.x + radius * Math.sin(theta) * Math.cos(phi),
    target.y + radius * Math.cos(theta),
    target.z + radius * Math.sin(theta) * Math.sin(phi),
  );
  cam.lookAt(target);
}

/**
 * Re-center the orbit target on a world point (e.g. center of a new model).
 * @param {THREE.Vector3} point - The new orbit target.
 */
export function focusOn(point) {
  target.copy(point);
  applyCamera();
}

/** Small numeric clamp helper. */
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
