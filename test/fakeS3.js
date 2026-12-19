// Minimal in-memory S3-compatible server for tests. It lets the e2e test exercise the real R2
// storage driver (AWS SDK v3, path-style requests) without Cloudflare credentials.
// Supports: HeadBucket, PutObject, GetObject. Request signatures are not verified.
const http = require('http');

function start(bucket) {
  const objects = new Map();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const [, b, ...rest] = decodeURIComponent(url.pathname).split('/');
    const key = rest.join('/');
    if (b !== bucket) { res.writeHead(404, { 'Content-Type': 'application/xml' }); return res.end('<Error><Code>NoSuchBucket</Code></Error>'); }
    if (!key && req.method === 'HEAD') { res.writeHead(200); return res.end(); }
    if (req.method === 'PUT') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c)).on('end', () => {
        objects.set(key, { body: Buffer.concat(chunks), type: req.headers['content-type'] || 'application/octet-stream' });
        res.writeHead(200, { ETag: '"fake"' });
        res.end();
      });
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const o = objects.get(key);
      if (!o) { res.writeHead(404, { 'Content-Type': 'application/xml' }); return res.end('<Error><Code>NoSuchKey</Code><Message>missing</Message></Error>'); }
      res.writeHead(200, { 'Content-Type': o.type, 'Content-Length': o.body.length });
      return res.end(req.method === 'GET' ? o.body : undefined);
    }
    res.writeHead(405); res.end();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, objects, endpoint: `http://127.0.0.1:${server.address().port}` })));
}

module.exports = { start };
