// Local-disk storage for offline development only (STORAGE_DRIVER=local). Production uses R2.
const fs = require('fs');
const path = require('path');

function create(dir) {
  const abs = (key) => {
    const p = path.resolve(dir, key);
    if (!p.startsWith(path.resolve(dir) + path.sep)) throw new Error('Invalid storage key');
    return p;
  };
  return {
    name: 'local',
    async check() { fs.mkdirSync(dir, { recursive: true }); },
    async put(key, buffer) {
      const p = abs(key);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, buffer, { mode: 0o600 });
    },
    async get(key) {
      const p = abs(key);
      if (!fs.existsSync(p)) return null;
      return { stream: fs.createReadStream(p), size: fs.statSync(p).size };
    },
  };
}

module.exports = { create };
