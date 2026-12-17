const express = require('express');
const { authMiddleware } = require('../utils/middleware');
const { handleTypingEvent } = require('../sockets/typingHandler');
const conversationService = require('../services/conversationService');

const router = express.Router();

router.get('/api/conversations', authMiddleware, async (req, res) => {
  const convos = await conversationService.listConversations(req.userId);
  res.json(convos);
});

router.post('/api/dms', authMiddleware, async (req, res) => {
  const result = await conversationService.createDm(req.userId, req.body?.otherUserId);
  res.status(result.status).json(result.body);
});

router.post('/api/typing', authMiddleware, handleTypingEvent);

router.post('/api/groups', authMiddleware, async (req, res) => {
  const { title, userIds } = req.body || {};
  const result = await conversationService.createGroupOrChannel(req.userId, title, userIds, false);
  res.status(result.status).json(result.body);
});

router.get('/api/groups/:id', authMiddleware, async (req, res) => {
  const result = await conversationService.getGroupById(req.userId, req.params.id);
  res.status(result.status).json(result.body);
});

router.post('/api/conversations/:id/invite', authMiddleware, async (req, res) => {
  const baseUrl = process.env.FRONTEND_URL || req.protocol + '://' + req.get('host');
  const result = await conversationService.createInvite(req.userId, req.params.id, baseUrl);
  res.status(result.status).json(result.body);
});

router.post('/api/join', authMiddleware, async (req, res) => {
  const { token } = req.body || {};
  const result = await conversationService.joinByInvite(req.userId, token);
  res.status(result.status).json(result.body);
});

router.post('/api/channels', authMiddleware, async (req, res) => {
  const { title, userIds } = req.body || {};
  const result = await conversationService.createGroupOrChannel(req.userId, title, userIds, true);
  res.status(result.status).json(result.body);
});

router.post('/api/groups/:id/leave', authMiddleware, async (req, res) => {
  const result = await conversationService.leaveGroup(req.userId, req.params.id);
  res.status(result.status).json(result.body);
});

router.get('/api/groups/:id/members', authMiddleware, async (req, res) => {
  const result = await conversationService.listGroupMembers(req.userId, req.params.id);
  res.status(result.status).json(result.body);
});

router.post('/api/groups/:id/members', authMiddleware, async (req, res) => {
  const result = await conversationService.addGroupMember(req.userId, req.params.id, req.body?.userId);
  res.status(result.status).json(result.body);
});

router.post('/api/groups/:id/promote', authMiddleware, async (req, res) => {
  const result = await conversationService.promoteMember(req.userId, req.params.id, req.body?.userId);
  res.status(result.status).json(result.body);
});

router.post('/api/groups/:id/mute', authMiddleware, async (req, res) => {
  const result = await conversationService.muteMember(
    req.userId, req.params.id, req.body?.userId, req.body?.minutes
  );
  res.status(result.status).json(result.body);
});

router.post('/api/groups/:id/demote', authMiddleware, async (req, res) => {
  const result = await conversationService.demoteMember(req.userId, req.params.id, req.body?.userId);
  res.status(result.status).json(result.body);
});

router.post('/api/groups/:id/unmute', authMiddleware, async (req, res) => {
  const result = await conversationService.unmuteMember(req.userId, req.params.id, req.body?.userId);
  res.status(result.status).json(result.body);
});

router.delete('/api/groups/:id/kick/:userId', authMiddleware, async (req, res) => {
  const result = await conversationService.kickMember(req.userId, req.params.id, req.params.userId);
  res.status(result.status).json(result.body);
});

module.exports = router;
