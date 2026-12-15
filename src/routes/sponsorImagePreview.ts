const fourCC = (bytes: Uint8Array, offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));

export const sponsorPreviewLimit = 96 * 1024;
export const sponsorPreviewVersionHeader = 'X-Sponsor-Image-Version';
export const sponsorImageVersionSql = "COALESCE(ads.image_key, 'legacy')";

/** Accept only static, metadata-free 4:3 display WebP produced by the admin encoder. */
export function isSponsorPreview(bytes: Uint8Array): boolean {
  if (bytes.length < 30 || bytes.length > sponsorPreviewLimit ||
      fourCC(bytes, 0) !== 'RIFF' || fourCC(bytes, 8) !== 'WEBP') return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== bytes.length - 8) return false;
  const expected = (width: number, height: number) => width === 480 && height === 360;
  const int24 = (offset: number) => view.getUint16(offset, true) + (bytes[offset + 2] << 16);
  let extended = false;
  let alpha = false;
  let found = false;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length || found) return false;
    const kind = fourCC(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size + (size & 1) > bytes.length) return false;
    switch (kind) {
      case 'VP8X':
        // Only the alpha feature is allowed: no animation, ICC, EXIF, or XMP.
        if (offset !== 12 || size !== 10 || bytes[start] !== 16 ||
            int24(start + 1) !== 0 || !expected(1 + int24(start + 4), 1 + int24(start + 7))) return false;
        extended = true;
        break;
      case 'ALPH':
        if (!extended || alpha || size < 2) return false;
        alpha = true;
        break;
      case 'VP8 ':
        if (size <= 10 || extended !== alpha || (bytes[start] & 1) !== 0 ||
            bytes[start + 3] !== 157 || bytes[start + 4] !== 1 || bytes[start + 5] !== 42 ||
            !expected(view.getUint16(start + 6, true) & 0x3fff, view.getUint16(start + 8, true) & 0x3fff)) return false;
        found = true;
        break;
      case 'VP8L': {
        if (alpha || size <= 5 || bytes[start] !== 47) return false;
        const packed = view.getUint32(start + 1, true);
        if ((packed >>> 29) !== 0 ||
            !expected((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1)) return false;
        found = true;
        break;
      }
      default: return false;
    }
    offset = start + size + (size & 1);
  }
  return found;
}

export function sponsorPreviewSchemaMissing(error: unknown): boolean {
  return /no such table:\s*(?:(?:main)\.)?sponsor_image_previews\b/i.test(String(error));
}
