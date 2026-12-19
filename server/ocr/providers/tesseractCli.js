// OCR provider: native Tesseract binary (brew install tesseract tesseract-lang / apt install tesseract-ocr tesseract-ocr-ben).
// Usually faster than the WASM build and can use the larger "tessdata_best" models.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../../config');

function exec(bin, args) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`${bin} failed: ${(stderr || err.message).toString().slice(0, 400)}`));
      resolve(stdout);
    });
  });
}

async function recognizeImage(imagePath) {
  const base = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jd-tess-')), 'out');
  try {
    await exec(config.ocr.tesseractBin, [imagePath, base, '-l', config.ocr.languages, 'txt', 'tsv']);
    const text = fs.readFileSync(`${base}.txt`, 'utf8');
    // Mean word confidence from the TSV output (conf = -1 for non-word rows).
    const confs = fs.readFileSync(`${base}.tsv`, 'utf8').split('\n').slice(1)
      .map((l) => l.split('\t')).filter((c) => c.length >= 12 && c[11].trim() && Number(c[10]) >= 0).map((c) => Number(c[10]));
    const confidence = confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : null;
    return { text, confidence };
  } finally {
    fs.rmSync(path.dirname(base), { recursive: true, force: true });
  }
}

module.exports = { name: 'tesseract-cli', languages: config.ocr.languages, recognizeImage, reset: async () => {} };
