import sharp from 'sharp';

/** Largest side kept, in pixels: plenty for the app header and an A4 invoice. */
const MAX_SIDE = 800;

/**
 * Every logo is stored as PNG (decided 28 Dec 2026), whatever was uploaded (PNG, JPG or WebP),
 * so the invoice PDF can always draw it. Turned upright from camera rotation, shrunk if large,
 * transparency kept. Re-encoding also drops anything hidden in the original file.
 */
export async function toPngLogo(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOn: 'error' })
    .rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toBuffer();
}
