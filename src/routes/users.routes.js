const express = require('express');
const { COOKIE_OPTIONS } = require('../config');
const { authMiddleware } = require('../utils/middleware');
const userService = require('../services/userService');

const router = express.Router();

router.get('/api/me', authMiddleware, async (req, res) => {
  const user = await userService.getCurrentUser(req.userId);
  if (!user) return res.status(404).json({ error: 'Не найдено' });
  res.json(user);
});

router.get('/api/display-name', authMiddleware, async (req, res) => {
  const data = await userService.getDisplayName(req.userId);
  res.json(data);
});

router.post('/api/display-name', authMiddleware, async (req, res) => {
  const result = await userService.updateDisplayName(req.userId, req.body?.displayName);
  res.status(result.status).json(result.body);
});

router.post('/api/change-password', authMiddleware, async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  const result = await userService.changePassword(req.userId, oldPassword, newPassword);
  res.status(result.status).json(result.body);
});

router.delete('/api/account', authMiddleware, async (req, res) => {
  const { password } = req.body || {};
  const result = await userService.deleteAccount(req.userId, password);
  if (result.clearCookie) {
    res.clearCookie('token', COOKIE_OPTIONS);
  }
  res.status(result.status).json(result.body);
});

router.get('/api/friends', authMiddleware, async (req, res) => {
  const friends = await userService.listFriends(req.userId);
  res.json(friends);
});

router.post('/api/friends', authMiddleware, async (req, res) => {
  const result = await userService.addFriendByCode(req.userId, req.body?.friendCode);
  res.status(result.status).json(result.body);
});

module.exports = router;
