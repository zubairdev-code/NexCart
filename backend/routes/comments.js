const express = require('express');
const router = express.Router();
const Comment = require('../models/Comment');
const { isAuthenticated } = require('../middleware/auth');

router.post('/product/:productId', isAuthenticated, async (req, res, next) => {
  try {
    await Comment.create({
      product: req.params.productId,
      user: req.user._id,
      text: req.body.text,
      parent: req.body.parent || null
    });
    req.flash('success', 'Comment posted.');
    res.redirect('back');
  } catch (err) {
    next(err);
  }
});

router.post('/:id/edit', isAuthenticated, async (req, res, next) => {
  try {
    const comment = await Comment.findOne({ _id: req.params.id, user: req.user._id });
    if (comment) {
      comment.text = req.body.text;
      await comment.save();
    }
    res.redirect('back');
  } catch (err) {
    next(err);
  }
});

router.post('/:id/delete', isAuthenticated, async (req, res, next) => {
  try {
    await Comment.deleteOne({ _id: req.params.id, user: req.user._id });
    req.flash('success', 'Comment deleted.');
    res.redirect('back');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
