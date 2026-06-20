/**
 * ============================================================================
 * context-menu.js — RIGHT-CLICK MENU ON THE 3D VIEWPORT
 * ----------------------------------------------------------------------------
 * Shows a small floating menu when the user right-clicks the 3D canvas, giving
 * quick access to the "Project from View" actions (the same thing the P key
 * does). Two entries:
 *   - "Project from View"            -> project the WHOLE model from this camera
 *   - "Project Selection from View"  -> project only the selected points
 *
 * The menu is a single reusable <div id="context-menu"> already present in
 * index.html; we populate its items, position it at the cursor, and hide it on
 * the next click anywhere. No menu is shown while a transform is mid-flight
 * (right-click is reserved for cancelling those).
 * ============================================================================
 */

import { state } from '../core/app-state.js';
import { isTransforming } from '../edit/transform-3d.js';
import { projectFromCurrentView } from '../uv/project-from-view.js';

let menuEl = null;

/** Wire up the context menu on the 3D canvas. Call once at startup. */
export function initContextMenu() {
  menuEl = document.getElementById('context-menu');
  const canvas = state.renderer.domElement;

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // Don't pop the menu when a transform is active — right-click cancels it.
    if (isTransforming()) return;
    showMenu(e.clientX, e.clientY);
  });

  // Any click elsewhere dismisses the menu.
  window.addEventListener('mousedown', (e) => {
    if (menuEl && !menuEl.contains(e.target)) hideMenu();
  });
}

/**
 * Build + position the menu at a screen coordinate and reveal it.
 * @param {number} x - Cursor X in client pixels.
 * @param {number} y - Cursor Y in client pixels.
 */
function showMenu(x, y) {
  const hasSel = state.selectedVertices.size > 0;
  menuEl.innerHTML = '';
  addItem('Project Whole Model from View', () => projectFromCurrentView('all'));
  addItem(
    `Project Selection from View${hasSel ? '' : ' (no selection)'}`,
    () => projectFromCurrentView('selection'),
    !hasSel, // disabled when nothing is selected
  );


  menuEl.style.display = 'block';
  menuEl.style.left = x + 'px';
  menuEl.style.top = y + 'px';
}

/**
 * Append one clickable row to the menu.
 * @param {string} label - Text shown in the row.
 * @param {Function} onClick - Action to run when chosen.
 * @param {boolean} [disabled] - When true the row is greyed out + inert.
 */
function addItem(label, onClick, disabled = false) {
  const item = document.createElement('div');
  item.className = 'context-menu-item' + (disabled ? ' disabled' : '');
  item.textContent = label;
  if (!disabled) {
    item.addEventListener('click', () => { hideMenu(); onClick(); });
  }
  menuEl.appendChild(item);
}

/** Hide the floating menu. */
function hideMenu() {
  if (menuEl) menuEl.style.display = 'none';
}
