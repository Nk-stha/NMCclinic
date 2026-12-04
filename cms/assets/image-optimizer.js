(function (window) {
  'use strict';

  var MAX_WIDTH = 1600;
  var WEBP_QUALITY = 0.82;
  var JPEG_FALLBACK_QUALITY = 0.85;
  var SUPPORTED_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(2) + ' MB';
    if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return bytes + ' B';
  }

  function detectMime(file) {
    if (file.type) return file.type.toLowerCase();
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    return SUPPORTED_EXT[ext] || '';
  }

  function replaceExtension(name, ext) {
    var base = name.replace(/\.[^.]+$/, '') || 'image';
    return base + '.' + ext;
  }

  function isAnimatedGif(file) {
    return file.arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf);
      var frames = 0;
      for (var i = 0; i < bytes.length - 2; i++) {
        // Graphic Control Extension (0x21 0xF9 0x04)
        if (bytes[i] === 0x21 && bytes[i + 1] === 0xF9 && bytes[i + 2] === 0x04) {
          frames++;
          if (frames > 1) return true;
        }
      }
      return false;
    }).catch(function () {
      return false;
    });
  }

  function loadImageSource(file) {
    if (typeof window.createImageBitmap === 'function') {
      return window.createImageBitmap(file, { imageOrientation: 'from-image' })
        .then(function (bitmap) {
          return {
            source: bitmap,
            width: bitmap.width,
            height: bitmap.height,
            cleanup: function () { if (bitmap.close) bitmap.close(); }
          };
        })
        .catch(function () {
          return loadViaImgElement(file);
        });
    }
    return loadViaImgElement(file);
  }

  function loadViaImgElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        resolve({
          source: img,
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
          cleanup: function () { URL.revokeObjectURL(url); }
        });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Unable to decode image. The file may be corrupted or unsupported.'));
      };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) { resolve(blob || null); }, mime, quality);
    });
  }

  function optimize(file, options) {
    options = options || {};
    var maxWidth = options.maxWidth || MAX_WIDTH;
    var quality = options.quality || WEBP_QUALITY;
    var mime = detectMime(file);

    if (!mime || mime.indexOf('image/') !== 0) {
      return Promise.reject(new Error('Unsupported file type. Please select a JPG, PNG, or WebP image.'));
    }

    if (mime === 'image/svg+xml') {
      return Promise.resolve({
        file: file,
        originalSize: file.size,
        optimizedSize: file.size,
        savingsPct: 0,
        skipped: true,
        reason: 'svg'
      });
    }

    var preCheck = mime === 'image/gif'
      ? isAnimatedGif(file).then(function (animated) { return animated ? 'animated-gif' : ''; })
      : Promise.resolve('');

    return preCheck.then(function (skipReason) {
      if (skipReason) {
        return {
          file: file,
          originalSize: file.size,
          optimizedSize: file.size,
          savingsPct: 0,
          skipped: true,
          reason: skipReason
        };
      }

      return loadImageSource(file).then(function (decoded) {
        var origW = decoded.width;
        var origH = decoded.height;
        var targetW = origW > maxWidth ? maxWidth : origW;
        var targetH = origW > maxWidth ? Math.max(1, Math.round(origH * (maxWidth / origW))) : origH;

        var canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        var ctx = canvas.getContext('2d');
        if (!ctx) {
          decoded.cleanup();
          throw new Error('Browser canvas is unavailable for image optimization.');
        }

        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(decoded.source, 0, 0, targetW, targetH);
        decoded.cleanup();

        return canvasToBlob(canvas, 'image/webp', quality).then(function (webpBlob) {
          var blobPromise;
          if (webpBlob && webpBlob.type === 'image/webp') {
            blobPromise = Promise.resolve({ blob: webpBlob, mime: 'image/webp', ext: 'webp' });
          } else {
            var fallbackMime = mime === 'image/png' ? 'image/png' : 'image/jpeg';
            var fallbackExt = fallbackMime === 'image/png' ? 'png' : 'jpg';
            blobPromise = canvasToBlob(canvas, fallbackMime, JPEG_FALLBACK_QUALITY).then(function (fb) {
              if (!fb) throw new Error('Browser failed to encode optimized image.');
              return { blob: fb, mime: fb.type || fallbackMime, ext: fallbackExt };
            });
          }

          return blobPromise.then(function (encoded) {
            canvas.width = 0;
            canvas.height = 0;

            var canKeepOriginal = origW <= maxWidth && (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp');
            var finalFile;
            if (canKeepOriginal && encoded.blob.size >= file.size) {
              finalFile = file;
            } else {
              finalFile = new File([encoded.blob], replaceExtension(file.name, encoded.ext), {
                type: encoded.mime,
                lastModified: Date.now()
              });
            }

            var savingsPct = file.size > 0
              ? Math.max(0, Math.round(((file.size - finalFile.size) / file.size) * 100))
              : 0;

            return {
              file: finalFile,
              originalSize: file.size,
              optimizedSize: finalFile.size,
              originalWidth: origW,
              originalHeight: origH,
              width: targetW,
              height: targetH,
              savingsPct: savingsPct,
              skipped: false,
              reason: finalFile === file ? 'kept-smaller-original' : ''
            };
          });
        });
      });
    });
  }

  window.NmcImageOptimizer = {
    optimize: optimize,
    formatBytes: formatBytes
  };
})(window);
