// Runs in the browser. Instagram only takes JPEG photos between 4:5 (tall) and
// 1.91:1 (wide), and iPhone photos are usually HEIC at 3:4, so photos are
// re-encoded and centre-cropped here before upload.

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_WIDTH = 1440;
const MIN_RATIO = 4 / 5;
const MAX_RATIO = 1.91;

/** The crop that brings a width×height into Instagram's allowed shapes. */
export function cropBox(width: number, height: number) {
  const ratio = width / height;
  if (ratio < MIN_RATIO) {
    const h = Math.round(width / MIN_RATIO);
    return { sx: 0, sy: Math.round((height - h) / 2), sw: width, sh: h };
  }
  if (ratio > MAX_RATIO) {
    const w = Math.round(height * MAX_RATIO);
    return { sx: Math.round((width - w) / 2), sy: 0, sw: w, sh: height };
  }
  return { sx: 0, sy: 0, sw: width, sh: height };
}

async function decode(
  file: File
): Promise<{ source: CanvasImageSource; width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(file);
    return { source: bitmap, width: bitmap.width, height: bitmap.height };
  } catch {
    // Safari decodes HEIC through <img> even where createImageBitmap can't.
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { source: img, width: img.naturalWidth, height: img.naturalHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export async function prepareImage(file: File): Promise<Blob> {
  const { source, width, height } = await decode(file);
  const { sx, sy, sw, sh } = cropBox(width, height);
  const scale = Math.min(1, MAX_WIDTH / sw);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser can’t prepare photos.');
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Couldn’t prepare that photo.'))),
      'image/jpeg',
      0.9
    )
  );
}
