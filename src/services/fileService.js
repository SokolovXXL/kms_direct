const path = require('path');
const fs = require('fs');
const { UPLOADS_DIR } = require('../config');

function formatUploadedFile(file) {
  const originalName = file.originalname;
  const fixedName = /[Ð-ÿ]/.test(originalName)
    ? Buffer.from(originalName, 'latin1').toString('utf8')
    : originalName;

  return {
    url: '/uploads/' + encodeURIComponent(file.filename),
    downloadUrl: '/api/files/' + encodeURIComponent(file.filename) + '?name=' + encodeURIComponent(fixedName),
    name: fixedName,
    type: file.mimetype
  };
}

function resolveSafeUploadPath(rawFilename) {
  const filename = path.basename(rawFilename);
  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '');
  if (!safeFilename || safeFilename !== filename) {
    return { status: 400 };
  }

  const resolvedPath = path.resolve(path.join(UPLOADS_DIR, safeFilename));
  if (!resolvedPath.startsWith(UPLOADS_DIR)) {
    return { status: 400 };
  }
  if (!fs.existsSync(resolvedPath)) {
    return { status: 404 };
  }

  return { status: 200, filename, resolvedPath };
}

module.exports = {
  formatUploadedFile,
  resolveSafeUploadPath,
};
