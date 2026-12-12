/**
 * Fast client-side pre-upload optimization for oversized camera/gallery photos.
 * Downscales massive images (> 2400px or > 900KB) while keeping sharp print quality
 * so mobile and counter uploads complete 5-10x faster.
 */
const MAX_DIMENSION_PX = 2400;
const OPTIMIZE_THRESHOLD_BYTES = 900 * 1024;

export async function prepareFileForFastUpload(file: File): Promise<File> {
  const mime = file.type.toLowerCase();
  if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime)) {
    return file;
  }
  if (file.size <= OPTIMIZE_THRESHOLD_BYTES) {
    return file;
  }
  if (typeof createImageBitmap !== 'function') {
    return file;
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = longest > MAX_DIMENSION_PX ? MAX_DIMENSION_PX / longest : 1;
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    // Encode as crisp print-grade JPEG unless original PNG might rely on alpha transparency
    const outputMime = mime === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outputMime, outputMime === 'image/jpeg' ? 0.88 : undefined)
    );
    if (!blob || blob.size >= file.size * 0.92) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '');
    const ext = outputMime === 'image/png' ? 'png' : 'jpg';
    return new File([blob], `${baseName}.${ext}`, {
      type: outputMime,
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
