// pdf-parse/worker must load before pdf-parse: it sets the DOMMatrix / Path2D / ImageData globals
// (from @napi-rs/canvas) that pdf.js needs in Node, and it ships the worker as a data URL because
// on serverless the worker file is not next to the bundle. Without it every PDF failed here with
// "DOMMatrix is not defined" (same setup as api/extract-pdf.js). Static imports also make the
// bundler include @napi-rs/canvas in the function.
import { getData as getPdfWorker } from "pdf-parse/worker";
import { PDFParse } from "pdf-parse";

PDFParse.setWorker(getPdfWorker());

// Response size limits for the images sent back with the text (Vercel caps the response body at 4.5 MB).
const IMG_MAX_BYTES = 1_400_000, IMG_TOTAL_BYTES = 3_200_000;

// Images of a PDF in page order: diagrams, screenshots, tables pasted as pictures. Logos and icons
// (width or height <= 150 px) and repeated images (the same logo on every page) are left out.
// Each page is read with its own parser: pdf.js waits forever for an image object that an earlier
// page already used (seen with a header logo repeated on every page), so one parser for the whole
// document can hang. Each page also has a time limit, and the whole read a time budget.
async function pdfImages(buffer, maxImages) {
  const images = [], seen = new Set();
  let skipped = 0, total = 0, pages = 0;
  const started = Date.now();
  const info = new PDFParse({ data: new Uint8Array(buffer) });
  try { pages = (await info.getInfo()).total ?? 0; } catch { pages = 0; } finally { info.destroy?.().catch?.(() => {}); }
  for (let page = 1; page <= pages; page++) {
    if (Date.now() - started > 20000) { skipped++; break; }
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    let found = [];
    try {
      const r = await Promise.race([
        parser.getImage({ partial: [page], imageThreshold: 150, imageDataUrl: true, imageBuffer: false }),
        new Promise(resolve => setTimeout(() => resolve(null), 4000)),
      ]);
      found = r?.pages?.[0]?.images ?? [];
    } catch { found = []; }
    finally { parser.destroy?.().catch?.(() => {}); }
    for (const im of found) {
      const m = /^data:(image\/[a-z]+);base64,(.+)$/i.exec(im.dataUrl ?? '');
      if (!m) continue;
      const [, media_type, data] = m;
      if (data.length < 2500) continue;                                 // blank or icon-sized
      const key = `${data.length}:${data.slice(0, 200)}:${data.slice(-200)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (images.length >= maxImages || data.length > IMG_MAX_BYTES || total + data.length > IMG_TOTAL_BYTES) { skipped++; continue; }
      images.push({ media_type, data, page, width: im.width, height: im.height });
      total += data.length;
    }
  }
  return { images, images_skipped: skipped };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  const { url, fileName, maxChars, images: wantImages, maxImages } = req.body ?? {};
  const MAX_IMAGES = Math.min(Math.max(parseInt(maxImages, 10) || 10, 1), 20);   // Settings → Spec quality → screenshots per Word document (size caps below still apply)
  // Default 15k chars; callers may ask for more (the spec generator asks for 120k), capped at 200k.
  const LIMIT = Math.min(Math.max(parseInt(maxChars, 10) || 15000, 1000), 200000);
  // Cut to LIMIT and say so in the text, so the AI never reads a cut document as complete.
  const out = (text, extra = {}) => {
    const t = text ?? "";
    if (t.length <= LIMIT) return res.json({ text: t, total_chars: t.length, ...extra });
    return res.json({
      text: t.slice(0, LIMIT) + `\n\n[... DOCUMENT TRUNCATED: only the first ${LIMIT} of ${t.length} characters are included. The rest exists but is not shown — do not report it as missing.]`,
      truncated: true, total_chars: t.length, ...extra,
    });
  };
  if (!url) return res.status(400).json({ error: "url required" });

  try {
    const response = await fetch(url);
    if (!response.ok) return res.status(400).json({ error: `Failed to fetch file: ${response.status}` });

    const ext = ((fileName || url).split(".").pop() || "").toLowerCase();

    // Plain text types — read directly
    if (["txt", "md", "csv", "json"].includes(ext)) {
      const text = await response.text();
      return out(text);
    }

    // HTML — strip tags
    if (ext === "html" || ext === "htm") {
      const html = await response.text();
      const text = html.replace(/<style[\s\S]*?<\/style>/gi, "")
                       .replace(/<script[\s\S]*?<\/script>/gi, "")
                       .replace(/<[^>]+>/g, " ")
                       .replace(/\s+/g, " ")
                       .trim();
      return out(text);
    }

    const buffer = Buffer.from(await response.arrayBuffer());

    // PDF
    if (ext === "pdf") {
      const parser = new PDFParse({ data: new Uint8Array(buffer) });
      let text;
      try { text = (await parser.getText()).text; }
      finally { await parser.destroy?.(); }
      text = (text ?? "").replace(/\n-- \d+ of \d+ --\n/g, "\n");
      if (!wantImages) return out(text);
      let extra = { images: [], images_skipped: 0 };
      try { extra = await pdfImages(buffer, MAX_IMAGES); } catch { /* text is still useful without images */ }
      return out(text, extra);
    }

    // DOCX
    if (ext === "docx") {
      const mammoth = (await import("mammoth")).default;
      const result = await mammoth.extractRawText({ buffer });
      const text = result.value.replace(/\n{3,}/g, "\n\n");
      if (!wantImages) return out(text);
      // Embedded images (screenshots with test data, SAP screens) in document order, so the AI can
      // read them too. Kept within the response size: up to 10 images, ~1.4 MB each, ~3.2 MB total;
      // an image repeated in the document (logo in every page header) is sent once.
      const images = [], seen = new Set();
      let skipped = 0, total = 0;
      const OK = /^image\/(png|jpe?g|gif|webp)$/i;
      await mammoth.convertToHtml({ buffer }, {
        convertImage: mammoth.images.imgElement(async image => {
          try {
            const type = (image.contentType || "").toLowerCase().replace("image/jpg", "image/jpeg");
            if (!OK.test(type)) { skipped++; return { src: "" }; }
            const data = await image.read("base64");
            if (data.length < 2500) return { src: "" };                       // icons / bullets
            const key = `${data.length}:${data.slice(0, 200)}:${data.slice(-200)}`;
            if (seen.has(key)) return { src: "" };                            // same logo in every page header
            seen.add(key);
            if (images.length >= MAX_IMAGES || data.length > IMG_MAX_BYTES || total + data.length > IMG_TOTAL_BYTES) { skipped++; return { src: "" }; }
            images.push({ media_type: type, data }); total += data.length;
          } catch { skipped++; }
          return { src: "" };
        }),
      });
      return out(text, { images, images_skipped: skipped });
    }

    // DOC (Word 97-2003 binary)
    if (ext === "doc") {
      const WordExtractor = (await import("word-extractor")).default;
      const doc = await new WordExtractor().extract(buffer);
      const parts = [doc.getBody(), doc.getFootnotes?.(), doc.getEndnotes?.(), doc.getHeaders?.({ includeFooters: true })]
        .filter(x => x && x.trim());
      return out(parts.join("\n\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n"));
    }

    // XLSX / XLS — convert each sheet to CSV-like text
    if (ext === "xlsx" || ext === "xls") {
      const XLSX = (await import("xlsx")).default;
      const wb = XLSX.read(buffer, { type: "buffer" });
      // Compact: one row per line with empty cells dropped (" | " between values), and
      // consecutive identical rows collapsed — test matrices repeat a lot and padded CSV
      // used to fill the whole budget with commas.
      const parts = wb.SheetNames.map(name => {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, blankrows: false, raw: false, defval: "" });
        const lines = [];
        let prev = null, count = 0;
        const flush = () => { if (prev !== null) lines.push(count > 1 ? `${prev}  (×${count})` : prev); };
        for (const r of rows) {
          const line = r.map(v => String(v ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" | ");
          if (!line) continue;
          if (line === prev) { count++; continue; }
          flush(); prev = line; count = 1;
        }
        flush();
        return `[Sheet: ${name}]\n${lines.join("\n")}`;
      });
      return out(parts.join("\n\n"));
    }

    return res.json({ text: "", warning: `Unsupported file type: ${ext}` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
