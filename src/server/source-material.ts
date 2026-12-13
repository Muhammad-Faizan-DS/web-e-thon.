import { fromBufferPromise, type ZipFile } from "yauzl";
import { ApiError, fail } from "./errors";

/**
 * Text from teaching material (PDF, PowerPoint, Word, plain text) for the AI question generator (PRD §24.8).
 * Each part is labelled "[Slide 3]" / "[Page 2]" so the AI can say where a question came from. Everything stays in
 * memory and nothing is stored. Old binary formats (.ppt, .doc) and scanned PDFs have no readable text and are refused
 * with a plain message.
 */
export const maxMaterialBytes = 4_000_000; // Vercel accepts request bodies up to 4.5 MB.
const maxUnzippedBytes = 20_000_000;
/** About 4–5k tokens: keeps one request inside Groq's free per-minute token budget. */
export const materialBudget = 18_000;

export type MaterialPart = { label: string; text: string };
export type Material = { name: string; kind: "pdf" | "slides" | "document" | "text"; parts: MaterialPart[] };

const kinds: Record<string, Material["kind"]> = { pdf: "pdf", pptx: "slides", docx: "document", txt: "text", md: "text" };

export function materialKind(name: string) {
  const extension = name.split(".").at(-1)?.toLowerCase() ?? "";
  const kind = kinds[extension];
  if (kind) return kind;
  if (extension === "ppt" || extension === "doc") fail(415, "MATERIAL_OLD_FORMAT", "Save the file as .pptx, .docx or PDF and upload it again.");
  return fail(415, "MATERIAL_TYPE", "Upload a PDF, PowerPoint (.pptx), Word (.docx) or text file.");
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) =>
  code[0] === "#" ? String.fromCodePoint(parseInt(code.slice(code[1].toLowerCase() === "x" ? 2 : 1), code[1].toLowerCase() === "x" ? 16 : 10))
    : entities[code] ?? whole);
const tidy = (text: string) => text.replace(/[ \t ]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();

/** Paragraph text from Office XML: one line per <a:p>/<w:p>, the runs (<a:t>/<w:t>) joined. */
export function officeText(xml: string, run: "a" | "w") {
  const paragraphs = xml.split(new RegExp(`</${run}:p>`));
  const runs = new RegExp(`<${run}:t(?:\\s[^>]*)?>([^<]*)</${run}:t>`, "g");
  return tidy(paragraphs.map((paragraph) => {
    const pieces = [...paragraph.replace(new RegExp(`<${run}:tab/>`, "g"), `<${run}:t> </${run}:t>`).matchAll(runs)].map((match) => decode(match[1]));
    return pieces.join("");
  }).filter((line) => line.trim()).join("\n"));
}

async function unzip(buffer: Buffer, wanted: (name: string) => boolean) {
  const files = new Map<string, string>();
  let archive: ZipFile | undefined;
  let total = 0;
  try {
    archive = await fromBufferPromise(buffer, { lazyEntries: true, validateEntrySizes: true });
    for await (const entry of archive.eachEntry()) {
      if (!wanted(entry.fileName)) continue;
      total += entry.uncompressedSize;
      if (total > maxUnzippedBytes) fail(413, "MATERIAL_TOO_LARGE", "The file has too much text. Upload one chapter or part at a time.");
      const pieces: Buffer[] = [];
      for await (const chunk of await archive.openReadStreamPromise(entry)) pieces.push(Buffer.from(chunk));
      files.set(entry.fileName, Buffer.concat(pieces).toString("utf8"));
    }
    return files;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    return fail(400, "MATERIAL_UNREADABLE", "The file could not be opened. Check it opens on your computer, then try again.");
  } finally { archive?.close(); }
}

const numbered = (pattern: RegExp) => (a: string, b: string) => Number(a.match(pattern)?.[1]) - Number(b.match(pattern)?.[1]);

async function slides(buffer: Buffer) {
  const slide = /^ppt\/slides\/slide(\d+)\.xml$/;
  const notes = /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/;
  const files = await unzip(buffer, (name) => slide.test(name) || notes.test(name) || /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/.test(name));
  // Notes are linked from each slide's relationships file; their own numbering can differ from the slide's.
  const noteFor = (name: string) => {
    const rels = files.get(name.replace("ppt/slides/", "ppt/slides/_rels/") + ".rels") ?? "";
    const target = rels.match(/Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/)?.[1];
    return target ? files.get("ppt/notesSlides/" + target) : undefined;
  };
  return [...files.keys()].filter((name) => slide.test(name)).sort(numbered(slide)).map((name, index) => {
    const note = noteFor(name);
    const speaker = note ? officeText(note, "a").replace(/^\d+$/gm, "").trim() : "";
    return { label: `Slide ${index + 1}`, text: tidy([officeText(files.get(name)!, "a"), speaker && "Speaker notes: " + speaker].filter(Boolean).join("\n")) };
  });
}

async function document(buffer: Buffer) {
  const files = await unzip(buffer, (name) => name === "word/document.xml");
  const xml = files.get("word/document.xml");
  if (!xml) fail(400, "MATERIAL_UNREADABLE", "The file could not be opened. Check it is a Word .docx file.");
  // Split on headings so long documents keep a sense of place; otherwise group about every 40 paragraphs.
  const paragraphs = xml.split("</w:p>");
  const parts: MaterialPart[] = [];
  let current: string[] = [];
  let label = "Start";
  const flush = () => { const text = officeText(current.join("</w:p>") + "</w:p>", "w"); if (text) parts.push({ label, text }); current = []; };
  for (const paragraph of paragraphs) {
    if (/<w:pStyle w:val="(?:Heading|Title)[^"]*"/i.test(paragraph)) {
      flush();
      label = "Section: " + (officeText(paragraph + "</w:p>", "w").slice(0, 60) || "untitled");
    } else if (current.length >= 40) { flush(); label = `${label.replace(/ \(cont\.\)$/, "")} (cont.)`; }
    current.push(paragraph);
  }
  flush();
  return parts;
}

async function pdf(buffer: Buffer) {
  const { extractText, getDocumentProxy } = await import("unpdf");
  try {
    const proxy = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await extractText(proxy, { mergePages: false });
    return text.map((page, index) => ({ label: `Page ${index + 1}`, text: tidy(page) }));
  } catch (error) {
    if (error instanceof Error && /password/i.test(error.name + error.message)) fail(400, "MATERIAL_LOCKED", "The PDF is password-protected. Save an unlocked copy and try again.");
    return fail(400, "MATERIAL_UNREADABLE", "The PDF could not be read. Check it opens on your computer, then try again.");
  }
}

function plain(buffer: Buffer) {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); } catch {
    return fail(400, "MATERIAL_UNREADABLE", "Save the text file as UTF-8 and try again.");
  }
  // Blank-line separated blocks, grouped so each part is a few paragraphs long.
  const blocks = text.split(/\n\s*\n/).map(tidy).filter(Boolean);
  const parts: MaterialPart[] = [];
  for (let i = 0; i < blocks.length; i += 8) parts.push({ label: `Part ${parts.length + 1}`, text: blocks.slice(i, i + 8).join("\n") });
  return parts;
}

export async function readMaterial(name: string, buffer: Buffer): Promise<Material> {
  const kind = materialKind(name);
  const parts = (kind === "pdf" ? await pdf(buffer) : kind === "slides" ? await slides(buffer) : kind === "document" ? await document(buffer) : plain(buffer))
    .filter((part) => part.text.replace(/\W/g, "").length > 0);
  const letters = parts.reduce((sum, part) => sum + part.text.replace(/\s/g, "").length, 0);
  if (letters < 200) {
    fail(422, "MATERIAL_NO_TEXT", kind === "pdf"
      ? "This PDF has almost no text to read. It may be scanned pages or pictures of slides: export it from the original file instead."
      : "This file has almost no text to write questions from. Pictures and diagrams cannot be read yet.");
  }
  return { name, kind, parts };
}

/**
 * Fits the material into the AI budget. Short files go whole. Long ones keep every part's label and an equal share of
 * its text, so questions still come from the whole file rather than only its first pages.
 */
export function fitMaterial(material: Material, budget = materialBudget) {
  const full = material.parts.reduce((sum, part) => sum + part.label.length + part.text.length + 4, 0);
  if (full <= budget) return { text: material.parts.map((part) => `[${part.label}]\n${part.text}`).join("\n\n"), coverage: 100, parts: material.parts.length };
  // Spread evenly; parts shorter than their share give the rest back to the others.
  const sorted = [...material.parts].sort((a, b) => a.text.length - b.text.length);
  let left = budget - material.parts.reduce((sum, part) => sum + part.label.length + 8, 0);
  const share = new Map<MaterialPart, number>();
  sorted.forEach((part, index) => {
    const each = Math.max(0, Math.floor(left / (sorted.length - index)));
    const take = Math.min(part.text.length, each);
    share.set(part, take);
    left -= take;
  });
  const text = material.parts.map((part) => {
    const take = share.get(part)!;
    if (take < 40) return "";
    const cut = part.text.length > take ? part.text.slice(0, take).replace(/\s+\S*$/, "") + " …" : part.text;
    return `[${part.label}]\n${cut}`;
  }).filter(Boolean).join("\n\n");
  const used = material.parts.reduce((sum, part) => sum + Math.min(part.text.length, share.get(part)!), 0);
  const total = material.parts.reduce((sum, part) => sum + part.text.length, 0);
  return { text, coverage: Math.max(1, Math.round((used / total) * 100)), parts: material.parts.length };
}
