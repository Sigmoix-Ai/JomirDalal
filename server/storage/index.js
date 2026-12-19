// Storage driver selection. Both drivers expose: check(), put(key, buffer, mime), get(key) -> {stream,size}|null
const config = require('../config');

let driver;
function storage() {
  if (!driver) {
    const { driver: name, r2, localDir } = config.storage;
    if (name === 'r2') driver = require('./r2').create(r2);
    else if (name === 'local') driver = require('./local').create(localDir);
    else throw new Error(`Unknown STORAGE_DRIVER "${name}" (use "r2" or "local")`);
  }
  return driver;
}

// Reads an object fully into memory (used by the OCR worker; files are capped at 15 MB).
async function getBuffer(key) {
  const obj = await storage().get(key);
  if (!obj) return null;
  const chunks = [];
  for await (const c of obj.stream) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

module.exports = { storage, getBuffer };
