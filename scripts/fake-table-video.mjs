// Genera un vídeo Y4M sintético para la prueba de humo: una mesa de madera con una hoja carta,
// vista por una cámara de geometría conocida. Chrome lo usa como cámara falsa
// (--use-file-for-fake-video-capture), así se prueba de punta a punta el anclaje a la mesa.
import { writeFile } from 'node:fs/promises';

const SHEET = { long: 0.2794, short: 0.2159 };

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(a) {
  const l = Math.hypot(...a);
  return a.map((v) => v / l);
}

/**
 * @returns {{ width: number, height: number, corners: number[], center: {x: number, y: number} }}
 *          esquinas y centro de la hoja en píxeles del vídeo.
 */
export function tableScene(width = 640, height = 360) {
  const fovDeg = 63;
  const focal = width / 2 / Math.tan((fovDeg * Math.PI) / 360);
  // Desde 46 cm de altura la hoja cabe entera también en una pantalla más panorámica que el vídeo.
  const eye = [0.05, -0.4, 0.46];
  const target = [0, -0.015, 0];
  const forward = norm(sub(target, eye));
  const right = norm(cross(forward, [0, 0, 1]));
  const down = cross(forward, right);
  const project = (X, Y) => {
    const d = sub([X, Y, 0], eye);
    const x = right[0] * d[0] + right[1] * d[1] + right[2] * d[2];
    const y = down[0] * d[0] + down[1] * d[1] + down[2] * d[2];
    const z = forward[0] * d[0] + forward[1] * d[1] + forward[2] * d[2];
    return { x: (focal * x) / z + width / 2, y: (focal * y) / z + height / 2 };
  };
  const a = (12 * Math.PI) / 180;
  const corners = [];
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    const dx = (sx * SHEET.short) / 2;
    const dy = (sy * SHEET.long) / 2;
    const p = project(dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a));
    corners.push(p.x, p.y);
  }
  return { width, height, corners, center: project(0, 0), heightCm: eye[2] * 100 };
}

function inside(q, x, y) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const c = (q[j * 2] - q[i * 2]) * (y - q[i * 2 + 1]) - (q[j * 2 + 1] - q[i * 2 + 1]) * (x - q[i * 2]);
    if (c === 0) continue;
    if (sign === 0) sign = Math.sign(c);
    else if (Math.sign(c) !== sign) return false;
  }
  return true;
}

/** Escribe el vídeo (unos pocos fotogramas iguales; Chrome lo reproduce en bucle). */
export async function writeTableVideo(path, frames = 4) {
  const scene = tableScene();
  const { width: w, height: h, corners } = scene;
  let seed = 7;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const Y = new Uint8Array(w * h);
  const U = new Uint8Array((w / 2) * (h / 2));
  const V = new Uint8Array((w / 2) * (h / 2));
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const n = (rand() - 0.5) * 18;
      const grain = Math.sin(x * 0.09 + Math.sin(y * 0.03) * 4) * 12;
      const shade = 1 - 0.25 * Math.hypot((x - w / 2) / w, (y - h / 2) / h);
      let r = (150 + n + grain) * shade;
      let g = (104 + n + grain * 0.7) * shade;
      let b = (68 + n * 0.6) * shade;
      if (inside(corners, x + 0.5, y + 0.5)) {
        const m = (rand() - 0.5) * 8;
        r = 232 * shade + m;
        g = 229 * shade + m;
        b = 220 * shade + m;
      }
      rgb[i * 3] = r;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = b;
      Y[i] = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
    }
  }
  for (let y = 0; y < h / 2; y++) {
    for (let x = 0; x < w / 2; x++) {
      let r = 0, g = 0, b = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const i = (y * 2 + dy) * w + x * 2 + dx;
        r += rgb[i * 3] / 4;
        g += rgb[i * 3 + 1] / 4;
        b += rgb[i * 3 + 2] / 4;
      }
      const j = y * (w / 2) + x;
      U[j] = Math.max(0, Math.min(255, Math.round(-0.1687 * r - 0.3313 * g + 0.5 * b + 128)));
      V[j] = Math.max(0, Math.min(255, Math.round(0.5 * r - 0.4187 * g - 0.0813 * b + 128)));
    }
  }
  const header = Buffer.from(`YUV4MPEG2 W${w} H${h} F30:1 Ip A1:1 C420jpeg\n`);
  const frameTag = Buffer.from('FRAME\n');
  const parts = [header];
  for (let f = 0; f < frames; f++) parts.push(frameTag, Buffer.from(Y), Buffer.from(U), Buffer.from(V));
  await writeFile(path, Buffer.concat(parts));
  return scene;
}
