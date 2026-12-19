// PDF helpers built on poppler-utils (pdfinfo / pdftotext / pdftoppm).
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('../config');

function exec(bin, args) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && err.code === 'ENOENT') {
        return reject(new Error(`"${bin}" is not installed. PDF processing needs poppler (macOS: brew install poppler, Ubuntu: apt install poppler-utils).`));
      }
      if (err) return reject(new Error(`${path.basename(bin)}: ${(stderr || err.message).toString().trim().slice(0, 300)}`));
      resolve(stdout.toString());
    });
  });
}

async function pageCount(file) {
  const out = await exec(config.ocr.pdfinfo, [file]);
  const m = out.match(/^Pages:\s+(\d+)/m);
  if (!m) throw new Error('Could not read the number of pages (the PDF may be damaged or password-protected).');
  return Number(m[1]);
}

async function textLayer(file, page) {
  try {
    return await exec(config.ocr.pdftotext, ['-f', String(page), '-l', String(page), '-layout', '-enc', 'UTF-8', file, '-']);
  } catch {
    return '';
  }
}

// Renders one page to PNG and returns its path (inside outDir).
async function renderPage(file, page, outDir) {
  const prefix = path.join(outDir, `p${page}`);
  await exec(config.ocr.pdftoppm, ['-f', String(page), '-l', String(page), '-r', String(config.ocr.pdfDpi), '-png', '-singlefile', file, prefix]);
  const out = `${prefix}.png`;
  if (!fs.existsSync(out)) throw new Error(`Page ${page} could not be rendered`);
  return out;
}

// Decide whether an embedded text layer is trustworthy. Many Bangla PDFs are typed with legacy
// (Bijoy/SutonnyMJ) fonts whose text layer is ASCII gibberish, so those pages are OCR'd instead.
function usableTextLayer(text) {
  const letters = (text.match(/[\p{L}]/gu) || []).length;
  if (letters < 40) return false;
  const legacy = (text.match(/[\u00A1-\u00FF\u2020\u2021\u02C6\u2030\u0160\u0152\u02DC]/g) || []).length;
  return legacy / letters < 0.02;
}

module.exports = { pageCount, textLayer, renderPage, usableTextLayer };
