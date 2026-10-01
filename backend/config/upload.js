const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const { cloudinary, isCloudinaryEnabled } = require('./cloudinary');

const ALLOWED_MIMES = ['image/jpeg', 'image/pjpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];

function fileFilter(req, file, cb) {
  if (ALLOWED_MIMES.includes(file.mimetype)) cb(null, true);
  else cb(new Error(`"${file.originalname}" isn't a supported image type.`), false);
}

/**
 * Builds a ready-to-use multer instance for a given upload target, plus a
 * matching `fileUrl` helper that returns the right public URL for a file
 * that instance just saved — whichever backend (Cloudinary or local disk)
 * actually handled it.
 *
 * @param {string} cloudFolder   Cloudinary folder, e.g. "veylo/avatars"
 * @param {object} opts
 * @param {string} [opts.localSubdir]  Subfolder under frontend/public/uploads used in local-disk mode.
 *                                     Left empty for products to preserve existing URLs like "/uploads/xxx.jpg".
 * @param {number} [opts.maxSizeMB]
 * @param {[number,number]} [opts.maxDimension]  Cloudinary-only: cap uploaded images to this width/height (keeps aspect ratio).
 */
function createUploader(cloudFolder, { localSubdir = '', maxSizeMB = 5, maxDimension = 1600 } = {}) {
  let storage;
  let fileFilterFn = fileFilter;

  if (isCloudinaryEnabled) {
    storage = new CloudinaryStorage({
      cloudinary,
      params: {
        folder: cloudFolder,
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'],
        transformation: [{ width: maxDimension, height: maxDimension, crop: 'limit' }]
      }
    });
  } else if (process.env.VERCEL) {
    // Vercel's filesystem is read-only, so local-disk uploads can't work there.
    // Fail with a clear message instead of a confusing crash.
    storage = multer.memoryStorage();
    fileFilterFn = (req, file, cb) =>
      cb(new Error('Image uploads need Cloudinary on this deployment. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in your Vercel environment variables.'), false);
  } else {
    const uploadDir = path.join(__dirname, '..', '..', 'frontend', 'public', 'uploads', localSubdir);
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

    storage = multer.diskStorage({
      destination: (req, file, cb) => cb(null, uploadDir),
      filename: (req, file, cb) => {
        const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
        cb(null, unique + path.extname(file.originalname));
      }
    });
  }

  // Vercel rejects request bodies over ~4.5MB before they reach the app, so cap files just under that.
  const effectiveMaxMB = process.env.VERCEL ? Math.min(maxSizeMB, 4) : maxSizeMB;
  const uploader = multer({ storage, fileFilter: fileFilterFn, limits: { fileSize: effectiveMaxMB * 1024 * 1024 } });

  // Returns the public URL to use for a just-uploaded file, regardless of backend.
  //  - Cloudinary: multer-storage-cloudinary sets file.path to the secure_url.
  //  - Local disk: built from the generated filename + the subfolder this uploader uses.
  const fileUrl = (file) =>
    isCloudinaryEnabled ? file.path : `/uploads/${localSubdir ? localSubdir + '/' : ''}${file.filename}`;

  return { upload: uploader, fileUrl };
}

/** Deletes an image (by its stored URL/path) from whichever backend holds it. Never throws. */
async function deleteUploadedImage(imageUrlOrPath) {
  try {
    if (!imageUrlOrPath) return;
    if (isCloudinaryEnabled && imageUrlOrPath.includes('res.cloudinary.com')) {
      // Derive the public_id from the URL: .../upload/v123456/veylo/products/abc123.jpg -> veylo/products/abc123
      const afterUpload = imageUrlOrPath.split('/upload/')[1];
      if (!afterUpload) return;
      const withoutVersion = afterUpload.replace(/^v\d+\//, '');
      const publicId = withoutVersion.replace(/\.[a-zA-Z0-9]+$/, '');
      await cloudinary.uploader.destroy(publicId);
    } else if (imageUrlOrPath.startsWith('/uploads/')) {
      const filePath = path.join(__dirname, '..', '..', 'frontend', 'public', imageUrlOrPath);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
    // External image URLs (imageUrls field, seed data from Unsplash, etc.) are left alone.
  } catch (err) {
    console.error('[upload] Failed to delete image:', imageUrlOrPath, err.message);
  }
}

// Product images — local subdir left empty so existing "/uploads/xxx.jpg" URLs keep working.
const products = createUploader('veylo/products', { localSubdir: '', maxSizeMB: 5, maxDimension: 1600 });

// Profile avatars — smaller size cap, own subfolder/Cloudinary folder, square-ish cap.
const avatars = createUploader('veylo/avatars', { localSubdir: 'avatars', maxSizeMB: 3, maxDimension: 600 });

// --- CV / resume uploads (job applications, see routes/careers.js) ---
// A CV is personal data, so it is never put in a public folder. The file is held in memory
// by multer and saved straight into MongoDB on the JobApplication document (this also works
// on Vercel, whose disk is read-only). It can only be downloaded through the authenticated
// admin/manager route (routes/dashboard.js: GET /hiring/applications/:id/cv).
const CV_ALLOWED_MIMES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
];
const CV_MAX_MB = 4; // also stays under Vercel's ~4.5MB request-body limit

const cvUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    if (CV_ALLOWED_MIMES.includes(file.mimetype)) cb(null, true);
    else cb(new Error(`"${file.originalname}" isn't a supported file type. Please upload a PDF or Word document.`), false);
  },
  limits: { fileSize: CV_MAX_MB * 1024 * 1024 }
});

// Default export stays the product uploader for backward compatibility with existing code.
module.exports = products.upload;
module.exports.fileUrl = products.fileUrl;
module.exports.avatarUpload = avatars.upload;
module.exports.avatarFileUrl = avatars.fileUrl;
module.exports.cvUpload = cvUpload;
module.exports.deleteUploadedImage = deleteUploadedImage;
module.exports.isCloudinaryEnabled = isCloudinaryEnabled;
