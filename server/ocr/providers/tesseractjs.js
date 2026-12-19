// OCR provider: tesseract.js (Tesseract LSTM compiled to WebAssembly).
// No native install. Language models (ben, eng) are downloaded once and cached in data/tessdata.
const fs = require('fs');
const config = require('../../config');

let workerPromise = null;

async function getWorker() {
  if (!workerPromise) {
    const { createWorker } = require('tesseract.js');
    fs.mkdirSync(config.ocr.tessdataCache, { recursive: true });
    const opts = { cachePath: config.ocr.tessdataCache };
    if (config.ocr.langPath) opts.langPath = config.ocr.langPath;
    workerPromise = createWorker(config.ocr.languages.split('+'), 1 /* LSTM */, opts).catch((e) => {
      workerPromise = null;
      throw new Error(`Could not start tesseract.js (language models: ${config.ocr.languages}). ` +
        `The first run downloads the models, so it needs internet access. ${e.message || e}`);
    });
  }
  return workerPromise;
}

async function reset() {
  const p = workerPromise;
  workerPromise = null;
  if (p) { try { (await p).terminate(); } catch { /* ignore */ } }
}

// Returns { text, confidence (0-100) } for one image file.
async function recognizeImage(imagePath) {
  const worker = await getWorker();
  const { data } = await worker.recognize(imagePath);
  return { text: data.text || '', confidence: typeof data.confidence === 'number' ? data.confidence : null };
}

module.exports = { name: 'tesseract.js', languages: config.ocr.languages, recognizeImage, reset };
