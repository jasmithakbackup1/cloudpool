const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 30 * 1024;
const STORAGE_SAVER_THRESHOLD_BYTES = 4 * 1024 * 1024;
const MAX_COMPRESS_SOURCE_BYTES = 50 * 1024 * 1024;

function canvasToWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
}

export async function compressImageForStorage(file: File): Promise<File> {
  if (
    !file.type.startsWith('image/') ||
    file.size <= STORAGE_SAVER_THRESHOLD_BYTES ||
    file.size > MAX_COMPRESS_SOURCE_BYTES ||
    typeof createImageBitmap !== 'function'
  ) {
    return file;
  }

  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const compressed = await canvasToWebp(canvas, 0.82);
    if (!compressed || compressed.type !== 'image/webp' || compressed.size >= file.size) return file;

    const filename = file.name.replace(/\.[^.]+$/, '') || file.name;
    return new File([compressed], `${filename}.webp`, {
      type: 'image/webp',
      lastModified: file.lastModified,
    });
  } finally {
    bitmap.close();
  }
}

export async function createPhotoThumbnail(file: File): Promise<Blob | undefined> {
  if (!file.type.startsWith('image/') || file.size > MAX_SOURCE_BYTES) return undefined;
  if (typeof createImageBitmap !== 'function') return undefined;

  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    for (const quality of [0.72, 0.55, 0.4]) {
      const thumbnail = await canvasToWebp(canvas, quality);
      if (!thumbnail) return undefined;
      if (thumbnail.type === 'image/webp' && thumbnail.size <= MAX_THUMBNAIL_BYTES) {
        return thumbnail;
      }
      if (thumbnail.type !== 'image/webp') return undefined;
    }
    return undefined;
  } finally {
    bitmap.close();
  }
}
