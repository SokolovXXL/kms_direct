const express = require('express');
const path = require('path');
const multer = require('multer');
const { MAX_UPLOAD_SIZE, UPLOADS_DIR } = require('../config');
const { authMiddleware, uploadLimiter, upload } = require('../utils/middleware');
const fileService = require('../services/fileService');

const router = express.Router();

// ---- File Upload ----
router.post('/api/upload', authMiddleware, uploadLimiter, (req, res, next) => {
  upload.single('file')(req, res, async (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ error: `Файл слишком большой. Максимум ${Math.round(MAX_UPLOAD_SIZE / 1024 / 1024)} МБ.` });
        }
        return res.status(400).json({ error: 'Ошибка загрузки файла: ' + err.message });
      }
      if (err.code === 'INVALID_MIME') {
        return res.status(400).json({ error: err.message });
      }
      return res.status(400).json({ error: 'Не удалось загрузить файл.' });
    }

    if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });

    res.json(fileService.formatUploadedFile(req.file));
  });
});

// ---- Static uploads (with path traversal guard) ----
router.use('/uploads', (req, res, next) => {
  const filename = path.basename(req.path);
  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '');
  if (safeFilename !== filename) return res.status(400).end();
  next();
}, express.static(UPLOADS_DIR));

// ---- File download ----
router.get('/api/files/:filename', (req, res) => {
  const resolved = fileService.resolveSafeUploadPath(req.params.filename);
  if (resolved.status !== 200) {
    return res.status(resolved.status).end();
  }

  const name = req.query.name;
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(name || resolved.filename)}`
  );
  res.sendFile(resolved.resolvedPath);
});

module.exports = router;
