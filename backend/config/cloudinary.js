const cloudinary = require('cloudinary').v2;

const isCloudinaryEnabled = !!(
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET
);

if (isCloudinaryEnabled) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
  });
} else {
  console.warn(
    '[cloudinary] CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET not set in .env — product images will be saved to the local disk instead. ' +
    'This works fine for local development, but on most free hosts (Render, Railway, etc.) the disk is wiped on every restart/redeploy, ' +
    'so set up Cloudinary before deploying. See .env.example.'
  );
}

module.exports = { cloudinary, isCloudinaryEnabled };
