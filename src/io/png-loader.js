/**
 * ============================================================================
 * png-loader.js — LOAD A .png (or .jpg) AS A TEXTURE FOR PROJECTION
 * ----------------------------------------------------------------------------
 * The user picks an image they want to project onto the model. We read it as a
 * data URL, decode it into an HTMLImageElement, and wrap it in a THREE.Texture.
 *   - The raw Image is used as the UV editor's background (right pane).
 *   - The THREE.Texture is applied to the mesh material (left pane) once UVs
 *     exist (after "Project from View").
 * ============================================================================
 */

import * as THREE from 'three';

/**
 * Read an image File and return both the decoded Image and a THREE.Texture.
 * @param {File} file - A .png/.jpg/.jpeg file chosen by the user.
 * @returns {Promise<{image: HTMLImageElement, texture: THREE.Texture}>}
 */
export function loadPng(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No image file provided.'));
    const name = file.name.toLowerCase();
    if (!/\.(png|jpg|jpeg)$/.test(name)) {
      return reject(new Error('Please choose a .png or .jpg image.'));
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read the image file.'));
    reader.onload = (e) => {
      const image = new Image();
      image.onerror = () => reject(new Error('Failed to decode the image.'));
      image.onload = () => {
        // Wrap the decoded image in a Three.js texture for the 3D material.
        const texture = new THREE.Texture(image);
        texture.needsUpdate = true;          // tell Three to upload the pixels
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.minFilter = THREE.LinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.flipY = true;                // match canvas/Three UV convention
        console.log(`[png-loader] Loaded image ${image.width}x${image.height}.`);
        resolve({ image, texture });
      };
      image.src = e.target.result; // data URL from the FileReader
    };
    reader.readAsDataURL(file);
  });
}
