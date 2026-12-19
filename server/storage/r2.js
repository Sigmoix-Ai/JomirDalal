// Cloudflare R2 storage (S3-compatible API). The bucket must be PRIVATE: files are only ever
// streamed through the app's authorised endpoints, never exposed by public bucket URLs.
const { S3Client, PutObjectCommand, GetObjectCommand, HeadBucketCommand } = require('@aws-sdk/client-s3');

function create(cfg) {
  const missing = ['accountId', 'accessKeyId', 'secretAccessKey', 'bucket'].filter((k) => !cfg[k] && !(k === 'accountId' && cfg.endpoint));
  if (missing.length) {
    const env = { accountId: 'R2_ACCOUNT_ID', accessKeyId: 'R2_ACCESS_KEY_ID', secretAccessKey: 'R2_SECRET_ACCESS_KEY', bucket: 'R2_BUCKET' };
    throw new Error(`Cloudflare R2 is not configured. Missing: ${missing.map((k) => env[k]).join(', ')}. See README (or set STORAGE_DRIVER=local for offline development).`);
  }
  const s3 = new S3Client({
    region: 'auto',
    endpoint: cfg.endpoint,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    forcePathStyle: true,
    // Cloudflare's recommended settings: only send/validate checksums when an operation requires them.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const Bucket = cfg.bucket;

  return {
    name: 'r2',
    async check() { await s3.send(new HeadBucketCommand({ Bucket })); },
    async put(key, buffer, mime) {
      await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: buffer, ContentType: mime, ContentLength: buffer.length }));
    },
    // Returns { stream, size } or null if the object does not exist.
    async get(key) {
      try {
        const r = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
        return { stream: r.Body, size: r.ContentLength };
      } catch (e) {
        if (e.name === 'NoSuchKey' || (e.$metadata && e.$metadata.httpStatusCode === 404)) return null;
        throw e;
      }
    },
  };
}

module.exports = { create };
