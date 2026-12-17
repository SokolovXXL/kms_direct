const express = require('express');
const { COOKIE_OPTIONS } = require('../config');
const { authLimiter } = require('../utils/middleware');
const userService = require('../services/userService');

const router = express.Router();

router.post('/api/register', authLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  const result = await userService.registerUser(username, password);
  if (result.token) {
    res.cookie('token', result.token, COOKIE_OPTIONS);
  }
  return res.status(result.status).json(result.body);
});

router.post('/api/login', authLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  const result = await userService.loginUser(username, password);
  if (result.token) {
    res.cookie('token', result.token, COOKIE_OPTIONS);
  }
  return res.status(result.status).json(result.body);
});

router.post('/api/logout', (req, res) => {
  userService.logoutUser(req.cookies.token);
  res.clearCookie('token', COOKIE_OPTIONS);
  res.json({ success: true });
});

module.exports = router;
