const express = require('express');
const { authMiddleware } = require('../utils/middleware');
const messageService = require('../services/messageService');

const router = express.Router();

router.get('/api/conversations/:id/messages', authMiddleware, async (req, res) => {
  const result = await messageService.getMessages(req.userId, req.params.id, req.query);
  res.status(result.status).json(result.body);
});

router.post('/api/conversations/:id/messages', authMiddleware, async (req, res) => {
  const { body, replyToId } = req.body || {};
  const result = await messageService.sendMessage(req.userId, req.params.id, body, replyToId);
  res.status(result.status).json(result.body);
});

router.delete('/api/messages/:id', authMiddleware, async (req, res) => {
  const result = await messageService.deleteMessage(req.userId, req.params.id);
  res.status(result.status).json(result.body);
});

router.post('/api/messages/:id/reactions', authMiddleware, async (req, res) => {
  const result = await messageService.toggleReaction(req.userId, req.params.id, req.body?.emoji);
  res.status(result.status).json(result.body);
});

module.exports = router;
