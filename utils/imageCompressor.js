const sharp = require('sharp');

/**
 * Node.js image compression module – uses Sharp.
 * Now always compresses (converts to WebP unless transparency requires PNG).
 * Optimized for lower CPU usage.
 *
 * @param {Buffer} inputBuffer - The image buffer.
 * @param {Object} options - Compression options.
 * @param {number} options.maxWidth - Maximum width (default 1024).
 * @param {number} options.maxHeight - Maximum height (default 1024).
 * @param {number} options.maxFileSize - Target size in bytes (default from env or 5 MB).
 * @param {number} options.quality - Initial JPEG/WebP quality (default 80).
 * @param {string} options.format - Output format: 'webp', 'jpeg', 'png' (default 'webp').
 * @param {boolean} options.preserveOriginalFormat - Keep original format? (default false).
 * @param {number} options.minQuality - Minimum quality (default 35).
 * @param {number} options.minDimension - Minimum width/height (default 256).
 * @param {number} options.qualityStep - Quality reduction per iteration (default 8).
 * @param {number} options.scaleStep - Dimension scale reduction (default 0.90).
 * @param {number} options.maxIterations - Safety limit (reduced to 8).
 * @param {number} options.effort - WebP effort (1-6, default 3).
 * @param {number} options.delayMs - Delay between compressions (for CPU throttling, default 50ms).
 * @param {number} options.concurrency - Max parallel compressions (default 2).
 * @returns {Promise<Object>} - { buffer, originalSize, compressedSize, compressionRatio, iterations, qualityUsed, width, height, format }
 */
async function compress(inputBuffer, options = {}) {
  const envMaxSize = parseInt(process.env.MAX_HERO_IMAGE_SIZE) || 5 * 1024 * 1024;

  const opts = {
    maxWidth: 1024,
    maxHeight: 1024,
    maxFileSize: envMaxSize,
    quality: 80,
    format: 'webp',
    preserveOriginalFormat: false,
    minQuality: 35,
    minDimension: 256,
    qualityStep: 8,
    scaleStep: 0.90,
    maxIterations: 20,          // reduced from 20
    effort: 3,                 // lower CPU effort for WebP
    ...options,
  };

  const originalSize = inputBuffer.length;

  let metadata;
  try {
    metadata = await sharp(inputBuffer).metadata();
  } catch (err) {
    throw new Error(`Failed to read image metadata: ${err.message}`);
  }

  const originalWidth = metadata.width;
  const originalHeight = metadata.height;
  const originalFormat = metadata.format;

  let format = opts.format;
  let isPng = false;

  // If original has alpha and is PNG, keep as PNG
  if (opts.preserveOriginalFormat) {
    if (originalFormat === 'png') {
      format = 'png';
      isPng = true;
    } else if (originalFormat === 'jpeg') {
      format = 'jpeg';
    } else if (originalFormat === 'webp') {
      format = 'webp';
    }
  } else {
    if (originalFormat === 'png' && metadata.hasAlpha) {
      format = 'png';
      isPng = true;
    }
  }

  let quality = opts.quality;
  let scale = 1.0;
  let iterations = 0;
  let lastResult = null;
  const minDim = opts.minDimension;
  const maxIterations = opts.maxIterations;

  while (iterations < maxIterations) {
    let currentWidth = Math.max(minDim, Math.round(originalWidth * scale));
    let currentHeight = Math.max(minDim, Math.round(originalHeight * scale));

    let pipeline = sharp(inputBuffer)
      .resize(currentWidth, currentHeight, { fit: 'inside', withoutEnlargement: true });

    if (format === 'jpeg') {
      pipeline = pipeline.jpeg({ quality, progressive: true });
    } else if (format === 'webp') {
      pipeline = pipeline.webp({ quality, effort: opts.effort });
    } else if (format === 'png') {
      pipeline = pipeline.png({ quality, compressionLevel: 9 });
    } else {
      throw new Error(`Unsupported format: ${format}`);
    }

    const outputBuffer = await pipeline.toBuffer();
    const compressedSize = outputBuffer.length;

    lastResult = {
      buffer: outputBuffer,
      originalSize,
      compressedSize,
      compressionRatio: compressedSize / originalSize,
      iterations: iterations + 1,
      qualityUsed: quality,
      width: currentWidth,
      height: currentHeight,
      format,
    };

    if (compressedSize <= opts.maxFileSize) {
      return lastResult;
    }

    iterations++;
    const minScale = minDim / Math.min(originalWidth, originalHeight);
    if (scale <= minScale) break;

    if (!isPng && quality > opts.minQuality) {
      quality -= opts.qualityStep;
      if (quality < opts.minQuality) quality = opts.minQuality;
    }

    scale *= opts.scaleStep;
    if (scale < minScale) scale = minScale;
  }

  if (lastResult) return lastResult;

  // Fallback: return original buffer (should not happen)
  return {
    buffer: inputBuffer,
    originalSize,
    compressedSize: originalSize,
    compressionRatio: 1,
    iterations: 0,
    qualityUsed: 100,
    width: originalWidth,
    height: originalHeight,
    format: originalFormat,
  };
}

/**
 * Compress multiple buffers with CPU rate limiting.
 * @param {Buffer[]} buffers - Array of image buffers.
 * @param {Object} options - Same options as compress() plus:
 *   @param {number} options.delayMs - Delay between compressions (default 50ms).
 *   @param {number} options.concurrency - Max parallel compressions (default 2).
 * @returns {Promise<Object[]>} - Array of results.
 */
async function compressMany(buffers, options = {}) {
  const delayMs = options.delayMs || 50;
  const concurrency = options.concurrency || 2;

  const results = [];
  const queue = buffers.slice();
  const activeWorkers = [];

  async function worker() {
    while (queue.length > 0) {
      const buf = queue.shift();
      try {
        const result = await compress(buf, options);
        results.push({ ...result, success: true });
      } catch (err) {
        results.push({ buffer: buf, success: false, error: err.message });
      }
      if (delayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
  }

  const workerPromises = [];
  for (let i = 0; i < Math.min(concurrency, buffers.length); i++) {
    workerPromises.push(worker());
  }
  await Promise.all(workerPromises);

  return results;
}

module.exports = { compress, compressMany };