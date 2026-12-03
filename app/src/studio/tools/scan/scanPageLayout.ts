export type ScanPageSize = 'fit' | 'standard';

// Mirror images_to_pdf's point rounding and zero-margin placement.
const roundPoints = (points: number) => Math.round(points * 100) / 100;

export function scanPageLayout(
  pixelWidth: number,
  pixelHeight: number,
  size: ScanPageSize,
  dpi = 96,
) {
  const naturalWidth = roundPoints((pixelWidth * 72) / dpi);
  const naturalHeight = roundPoints((pixelHeight * 72) / dpi);
  if (size === 'fit') {
    return {
      width: naturalWidth,
      height: naturalHeight,
      imageWidth: naturalWidth,
      imageHeight: naturalHeight,
      x: 0,
      y: 0,
    };
  }
  const width = 595.28;
  const height = 841.89;
  const scale = Math.min(width / naturalWidth, height / naturalHeight);
  const imageWidth = roundPoints(naturalWidth * scale);
  const imageHeight = roundPoints(naturalHeight * scale);
  return {
    width,
    height,
    imageWidth,
    imageHeight,
    x: roundPoints((width - imageWidth) / 2),
    y: roundPoints((height - imageHeight) / 2),
  };
}
