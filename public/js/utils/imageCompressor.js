/**
 * ImageCompressor – Global reusable image compression module
 * Automatically iterates compression until file size <= maxFileSize.
 * 
 * Global defaults are set below. You can override them by passing options
 * to the compress() or compressMany() functions.
 * 
 * Usage:
 *   const result = await ImageCompressor.compress(file);
 *   // or with custom options:
 *   const result = await ImageCompressor.compress(file, { maxWidth: 600, quality: 0.9 });
 * 
 * Returns: File object with metadata: originalSize, compressedSize, compressionRatio, iterations, qualityUsed, width, height
 */
const ImageCompressor = (() => {
  // ---- Read environment variables (exposed via window.__ENV__) ----
  const ENV = window.__ENV__ || {};
  const MAX_FILE_SIZE = ENV.MAX_HERO_IMAGE_SIZE || 5 * 1024 * 1024; // fallback 5 MB

  // ---- Global defaults (all future uploads will use these) ----
  const DEFAULT_OPTIONS = {
    maxWidth: 800,                // global max width
    maxHeight: 800,               // global max height
    maxFileSize: MAX_FILE_SIZE,   // from .env (e.g., 512000 for 500 KB)
    quality: 0.8,                 // default quality (0.8)
    format: 'webp',               // output format
    skipIfSmaller: false,         // always compress (do not skip even if already small)
    preserveOriginalFormat: false,// convert to webp (lossy) – set true to keep PNG/JPEG
    minQuality: 0.35,             // minimum quality to attempt
    minDimension: 128,            // allow shrinking down to 128px
    qualityStep: 0.08,            // how much to reduce quality each iteration
    scaleStep: 0.90,              // how much to scale down dimensions each iteration
    maxIterations: 20             // safety limit to prevent infinite loops
  };

  /**
   * Compress a single image file with automatic iterative size reduction.
   * @param {File} file - The image file to compress.
   * @param {Object} options - Compression options (merged with DEFAULT_OPTIONS).
   * @returns {Promise<File>} - The compressed file, with metadata attached.
   */
  async function compress(file, options = {}) {
    const opts = { ...DEFAULT_OPTIONS, ...options };
    const image = await loadImage(file);
    const originalWidth = image.width;
    const originalHeight = image.height;
    const originalSize = file.size;

    // Determine output format and mime type
    let format = opts.format;
    let mimeType = getMimeType(format);
    let isPng = false;

    if (opts.preserveOriginalFormat) {
      const origType = file.type;
      if (origType === 'image/png') {
        format = 'png';
        mimeType = 'image/png';
        isPng = true;
      } else if (origType === 'image/jpeg') {
        format = 'jpeg';
        mimeType = 'image/jpeg';
      } else if (origType === 'image/webp') {
        format = 'webp';
        mimeType = 'image/webp';
      }
    } else {
      // Check if PNG has transparency; if yes, keep PNG
      if (file.type === 'image/png') {
        const hasAlpha = await hasTransparencyFast(image);
        if (hasAlpha) {
          format = 'png';
          mimeType = 'image/png';
          isPng = true;
        }
      }
    }

    // Always compress – skipIfSmaller is false by default
    let quality = opts.quality;
    let scale = 1.0;
    let iterations = 0;
    let lastCompressedFile = null;
    const minDim = opts.minDimension;
    const maxIterations = opts.maxIterations;

    while (iterations < maxIterations) {
      let currentWidth = Math.max(minDim, Math.round(originalWidth * scale));
      let currentHeight = Math.max(minDim, Math.round(originalHeight * scale));

      const compressedBlob = await compressImageToBlob(image, currentWidth, currentHeight, mimeType, quality);
      if (!compressedBlob) {
        if (lastCompressedFile) break;
        return attachMetadata(file, originalSize, originalSize, 0, 1, 1, originalWidth, originalHeight);
      }

      const compressedSize = compressedBlob.size;
      const compressedFile = new File([compressedBlob], getOutputFileName(file, format), { type: mimeType });
      lastCompressedFile = compressedFile;

      if (compressedSize <= opts.maxFileSize) {
        return attachMetadata(
          compressedFile,
          originalSize,
          compressedSize,
          compressedSize / originalSize,
          iterations + 1,
          quality,
          currentWidth,
          currentHeight
        );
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

    if (lastCompressedFile) {
      const finalSize = lastCompressedFile.size;
      return attachMetadata(
        lastCompressedFile,
        originalSize,
        finalSize,
        finalSize / originalSize,
        iterations,
        quality,
        0,
        0
      );
    }

    return attachMetadata(file, originalSize, originalSize, 0, 0, 1, originalWidth, originalHeight);
  }

  /**
   * Internal function to compress image to Blob with given dimensions and quality.
   */
  function compressImageToBlob(image, width, height, mimeType, quality) {
    return new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, width, height);
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    });
  }

  /**
   * Load image from a File object.
   */
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = e.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /**
   * Fast transparency detection (sample every 10th pixel).
   */
  function hasTransparencyFast(image) {
    return new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      const imageData = ctx.getImageData(0, 0, image.width, image.height);
      const data = imageData.data;
      const step = 10;
      for (let i = 3; i < data.length; i += 4 * step) {
        if (data[i] < 255) {
          resolve(true);
          return;
        }
      }
      resolve(false);
    });
  }

  /**
   * Get MIME type for a given format.
   */
  function getMimeType(format) {
    switch (format) {
      case 'webp': return 'image/webp';
      case 'png': return 'image/png';
      case 'jpeg': return 'image/jpeg';
      default: return 'image/webp';
    }
  }

  /**
   * Get file extension for a given format.
   */
  function getExtension(format) {
    switch (format) {
      case 'webp': return 'webp';
      case 'png': return 'png';
      case 'jpeg': return 'jpg';
      default: return 'webp';
    }
  }

  /**
   * Generate output file name with correct extension.
   */
  function getOutputFileName(originalFile, format) {
    const ext = getExtension(format);
    const base = originalFile.name.replace(/\.[^.]+$/, '');
    return `${base}.${ext}`;
  }

  /**
   * Attach metadata to a File object.
   */
  function attachMetadata(file, originalSize, compressedSize, compressionRatio, iterations, qualityUsed, width, height) {
    Object.defineProperty(file, 'originalSize', { value: originalSize, enumerable: false });
    Object.defineProperty(file, 'compressedSize', { value: compressedSize, enumerable: false });
    Object.defineProperty(file, 'compressionRatio', { value: compressionRatio, enumerable: false });
    Object.defineProperty(file, 'iterations', { value: iterations, enumerable: false });
    Object.defineProperty(file, 'qualityUsed', { value: qualityUsed, enumerable: false });
    Object.defineProperty(file, 'width', { value: width, enumerable: false });
    Object.defineProperty(file, 'height', { value: height, enumerable: false });
    return file;
  }

  /**
   * Compress multiple files sequentially.
   */
  async function compressMany(files, options = {}) {
    const results = [];
    for (const file of files) {
      try {
        const compressed = await compress(file, options);
        results.push({ original: file, compressed, success: true });
      } catch (err) {
        results.push({ original: file, error: err.message, success: false });
      }
    }
    return results;
  }

  return { compress, compressMany };
})();

// Expose globally
window.ImageCompressor = ImageCompressor;