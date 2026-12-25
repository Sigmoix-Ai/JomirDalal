// Upload validation + private object storage (Cloudflare R2). Files are only streamed through
// authorised API endpoints; the bucket itself is never public.
const crypto = require('crypto');
const multer = require('multer');
const config = require('./config');
const { storage } = require('./storage');
const { HttpError } = require('./util');

const EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

// Detect the real type from the file's first bytes (the browser-supplied type is not trusted).
function sniffMime(buf) {
  if (!buf || buf.length < 8) return null;
  if (buf.slice(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

// Stores the buffer under an unguessable key and returns the key. e.g. documents/property-12/2026/…pdf
async function save(buf, prefix, mime) {
  const key = `${prefix}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${EXT[mime]}`;
  await storage().put(key, buf, mime);
  return key;
}

function uploader(maxBytes, field, maxCount) {
  const m = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxBytes, files: maxCount } });
  const handler = maxCount > 1 ? m.array(field, maxCount) : m.single(field);
  return (req, res, next) => handler(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(400, `File is too large. Maximum size is ${Math.round(maxBytes / 1048576)} MB.`));
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return next(new HttpError(400, `Too many files (max ${maxCount}).`));
    next(new HttpError(400, err.message));
  });
}

async function sendFile(res, key, mime, name, download) {
  const obj = await storage().get(key);
  if (!obj) throw new HttpError(404, 'File not found in storage');
  res.setHeader('Content-Type', mime);
  if (obj.size != null) res.setHeader('Content-Length', obj.size);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  const safe = String(name || 'file').replace(/[^\w.\- ]+/g, '_');
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safe}"`);
  await new Promise((resolve, reject) => {
    obj.stream.on('error', reject);
    res.on('finish', resolve).on('close', resolve);
    obj.stream.pipe(res);
  });
}

module.exports = {
  sniffMime, save, sendFile,
  documentUpload: uploader(config.maxDocumentBytes, 'file', 1),
  imageUpload: uploader(config.maxImageBytes, 'images', config.maxImagesPerProperty),
  photoUpload: uploader(config.maxImageBytes, 'photo', 1),
};
