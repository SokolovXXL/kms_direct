const crypto = require('crypto');
const path = require('path');
const fsPromises = require('fs').promises;
const { UPLOADS_DIR } = require('../config');

function generateFriendCode(length = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const randomBytes = crypto.randomBytes(length);
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars[randomBytes[i] % chars.length];
  }
  return result;
}

async function removeUploadedFilesFromBody(body) {
  if (!body?.includes('/uploads/')) return;
  const matches = body.match(/\/uploads\/([^"'\s]+)/g);
  if (!matches) return;
  for (const match of matches) {
    try {
      const filename = path.basename(new URL(match, 'http://dummy').pathname.split('?')[0]);
      const filePath = path.join(UPLOADS_DIR, filename);
      if (filePath.startsWith(UPLOADS_DIR)) {
        await fsPromises.unlink(filePath).catch(() => {});
      }
    } catch (_) {}
  }
}

module.exports = {
  generateFriendCode,
  removeUploadedFilesFromBody,
};
