const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const addressSchema = new mongoose.Schema(
  {
    label: { type: String, default: 'Home' },
    street: String,
    city: String,
    state: String,
    postalCode: String,
    country: String,
    isDefault: { type: Boolean, default: false }
  },
  { _id: true }
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true },
    phone: { type: String, trim: true },
    role: {
      type: String,
      enum: ['customer', 'staff', 'manager', 'admin'],
      default: 'customer'
    },
    addresses: [addressSchema],
    wishlist: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
    isActive: { type: Boolean, default: true },
    lastLogin: Date,

    // Profile picture: either an uploaded photo (avatar) or a chosen letter-avatar color.
    // If avatar is empty, the UI shows a colored circle with the user's initial instead.
    avatar: { type: String, default: '' },
    avatarColor: { type: String, default: '' },

    // Email verification (signup)
    isEmailVerified: { type: Boolean, default: false },
    emailVerifyCode: { type: String, default: null },
    emailVerifyExpires: { type: Date, default: null },

    // Set when an admin/manager creates the account for someone (hiring): they must pick their
    // own password on first login (enforced in app.js).
    mustChangePassword: { type: Boolean, default: false },

    // Loyalty points + referrals (see utils/loyalty.js)
    loyaltyPoints: { type: Number, default: 0, min: 0 },
    loyaltyHistory: [{ points: Number, reason: String, at: { type: Date, default: Date.now }, _id: false }],
    referralCode: { type: String, unique: true, sparse: true },
    referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    referralRewarded: { type: Boolean, default: false },

    // Forgot-password flow
    resetPasswordCode: { type: String, default: null },
    resetPasswordExpires: { type: Date, default: null }
  },
  { timestamps: true }
);

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

userSchema.methods.comparePassword = function (candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.methods.canManage = function () {
  return ['admin', 'manager', 'staff'].includes(this.role);
};

module.exports = mongoose.model('User', userSchema);
