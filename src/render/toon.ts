import {
  BackSide,
  DataTexture,
  Mesh,
  MeshBasicMaterial,
  MeshToonMaterial,
  NearestFilter,
  RedFormat,
  type ColorRepresentation,
} from 'three';

/**
 * Estilo "juguete de cómic": sombreado en 3 tonos y contorno oscuro (técnica del casco invertido:
 * una copia algo mayor del objeto, de color tinta, de la que solo se ven las caras traseras).
 * Barato: sin posprocesado, un draw call extra por pieza con contorno.
 */
const gradient = new DataTexture(new Uint8Array([90, 170, 255]), 3, 1, RedFormat);
gradient.minFilter = NearestFilter;
gradient.magFilter = NearestFilter;
gradient.generateMipmaps = false;
gradient.needsUpdate = true;

export function toon(color: ColorRepresentation, emissive: ColorRepresentation = 0x000000, emissiveIntensity = 0): MeshToonMaterial {
  return new MeshToonMaterial({ color, gradientMap: gradient, emissive, emissiveIntensity });
}

export const outlineMaterial = new MeshBasicMaterial({ color: 0x0b0c1a, side: BackSide });

/**
 * Añade a `mesh` un contorno: una copia con la misma geometría, posición y giro, un poco más grande.
 * @param thickness grosor relativo al tamaño de la pieza (0,08 = 8 %).
 */
export function addOutline(mesh: Mesh, thickness = 0.08): Mesh {
  const shell = new Mesh(mesh.geometry, outlineMaterial);
  shell.position.copy(mesh.position);
  shell.rotation.copy(mesh.rotation);
  shell.scale.copy(mesh.scale).multiplyScalar(1 + thickness);
  shell.renderOrder = mesh.renderOrder;
  mesh.parent?.add(shell);
  return shell;
}
