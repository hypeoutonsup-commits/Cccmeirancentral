import zlib from "node:zlib";

export const SAFETY_MESSAGE = "This file type is not allowed for safety.";

const BLOCKED_EXT = new Set([
  "exe", "msi", "dll", "com", "scr", "apk", "aab", "ipa", "dmg", "pkg", "app", "deb", "rpm",
  "bat", "cmd", "ps1", "vbs", "js", "mjs", "jse", "wsf", "sh", "bash", "py", "rb", "pl", "php", "jar", "jnlp", "hta", "lnk", "reg", "inf",
  "docm", "dotm", "xlsm", "xlsb", "xltm", "pptm", "potm", "ppam", "ppsm", "xlam", "doc", "xls", "ppt", "rtf", "chm", "one", "iso", "img", "vhd", "cab", "swf",
  "zip", "rar", "7z", "tar", "gz", "tgz", "bz2",
  "html", "htm", "svg", "xml", "xhtml",
]);

const ALLOWED = {
  jpg: { kind: "photo", type: "image/jpeg" },
  jpeg: { kind: "photo", type: "image/jpeg" },
  png: { kind: "photo", type: "image/png" },
  gif: { kind: "photo", type: "image/gif" },
  webp: { kind: "photo", type: "image/webp" },
  heic: { kind: "photo", type: "image/heic" },
  mp3: { kind: "audio", type: "audio/mpeg" },
  m4a: { kind: "audio", type: "audio/mp4" },
  aac: { kind: "audio", type: "audio/aac" },
  wav: { kind: "audio", type: "audio/wav" },
  ogg: { kind: "audio", type: "audio/ogg" },
  opus: { kind: "audio", type: "audio/ogg" },
  mp4: { kind: "video", type: "video/mp4" },
  mov: { kind: "video", type: "video/quicktime" },
  webm: { kind: "video", type: "video/webm" },
  "3gp": { kind: "video", type: "video/3gpp" },
  pdf: { kind: "document", type: "application/pdf" },
  txt: { kind: "document", type: "text/plain" },
  csv: { kind: "document", type: "text/csv" },
  docx: { kind: "document", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  xlsx: { kind: "document", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  pptx: { kind: "document", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
};

export const LIMITS = {
  photo: 5 * 1024 * 1024,
  video: 50 * 1024 * 1024,
  audio: 20 * 1024 * 1024,
  document: 20 * 1024 * 1024,
};

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);
const MEDIA_KINDS = new Set(["photo", "audio", "video"]);

export function extensionOf(filename) {
  const name = String(filename || "").split(/[\\/]/).pop() || "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function kindForExtension(ext) {
  return ALLOWED[ext]?.kind || "";
}

export function contentTypeForExtension(ext) {
  return ALLOWED[ext]?.type || "";
}

export function isMediaKind(kind) {
  return MEDIA_KINDS.has(kind);
}

function fail(reason) {
  const error = new Error(SAFETY_MESSAGE);
  error.status = 400;
  error.blocked = true;
  error.reason = reason;
  return error;
}

function startsWith(buffer, bytes) {
  if (!buffer || buffer.length < bytes.length) return false;
  return bytes.every((value, index) => buffer[index] === value);
}

function ascii(buffer, start, end) {
  return buffer.toString("ascii", start, end);
}

export function dangerousMagic(buffer) {
  if (!buffer || buffer.length < 2) return false;
  if (buffer[0] === 0x4d && buffer[1] === 0x5a) return true;
  if (buffer.length >= 4 && buffer[0] === 0x7f && ascii(buffer, 1, 4) === "ELF") return true;
  if (buffer.length >= 4) {
    const word = buffer.readUInt32BE(0);
    if ([0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(word)) return true;
  }
  const head = buffer.subarray(0, Math.min(buffer.length, 64)).toString("utf8");
  if (head.startsWith("#!")) return true;
  return false;
}

function looksLikeHtml(buffer) {
  const text = buffer.subarray(0, Math.min(buffer.length, 256)).toString("utf8").trim().toLowerCase();
  return text.startsWith("<!doctype html") || text.startsWith("<html") || text.startsWith("<svg") || text.startsWith("<?xml") || text.startsWith("<xhtml");
}

function ftypBrand(buffer) {
  if (buffer.length < 12 || ascii(buffer, 4, 8) !== "ftyp") return "";
  return ascii(buffer, 8, 12).replace(/\0/g, "").trim();
}

export function sniffAllowed(buffer) {
  if (!buffer || buffer.length < 4) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  if (ascii(buffer, 0, 6) === "GIF87a" || ascii(buffer, 0, 6) === "GIF89a") return "image/gif";
  if (buffer.length >= 12 && ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 12) === "WEBP") return "image/webp";
  if (buffer.length >= 12 && ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 12) === "WAVE") return "audio/wav";
  const brand = ftypBrand(buffer);
  if (brand) {
    if (brand.startsWith("qt")) return "video/quicktime";
    if (HEIC_BRANDS.has(brand) || brand.startsWith("hei")) return "image/heic";
    if (brand.startsWith("M4A") || brand.startsWith("M4B") || brand === "M4A ") return "audio/mp4";
    if (brand.startsWith("3gp") || brand.startsWith("3g2")) return "video/3gpp";
    return "video/mp4";
  }
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return "video/webm";
  if (ascii(buffer, 0, 3) === "ID3" || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  if (buffer[0] === 0xff && (buffer[1] & 0xf6) === 0xf0) return "audio/aac";
  if (ascii(buffer, 0, 4) === "OggS") return "audio/ogg";
  if (ascii(buffer, 0, 4) === "%PDF") return "application/pdf";
  if (buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07)) return "application/zip";
  return null;
}

function archiveMagic(buffer) {
  if (!buffer || buffer.length < 4) return false;
  if (ascii(buffer, 0, 4) === "Rar!") return true;
  if (buffer[0] === 0x37 && buffer[1] === 0x7a && buffer[2] === 0xbc && buffer[3] === 0xaf) return true;
  if (buffer[0] === 0x1f && buffer[1] === 0x8b) return true;
  if (buffer.length > 262 && ascii(buffer, 257, 262) === "ustar") return true;
  if (ascii(buffer, 0, 4) === "MSCF") return true;
  return false;
}

function oleMagic(buffer) {
  return startsWith(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
}

function pdfHaystack(buffer) {
  let text = buffer.toString("latin1");
  const stream = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  let count = 0;
  while ((match = stream.exec(text)) && count < 40) {
    count += 1;
    const raw = Buffer.from(match[1], "latin1");
    try {
      text += `\n${zlib.inflateSync(raw).toString("latin1")}`;
    } catch {
      try {
        text += `\n${zlib.inflateRawSync(raw).toString("latin1")}`;
      } catch {
        // Uncompressed or unknown stream. The raw bytes are already in the haystack.
      }
    }
  }
  return text;
}

function inspectPdf(buffer) {
  const text = pdfHaystack(buffer);
  if (/\/JavaScript\b|\/JS\b|\/Launch\b|\/OpenAction\b|\/EmbeddedFiles?\b|\/EmbeddedFile\b/.test(text)) {
    throw fail("pdf-active");
  }
}

function inspectOoxml(buffer, ext) {
  const text = buffer.toString("latin1").toLowerCase();
  if (!text.includes("[content_types].xml")) throw fail("ooxml-shape");
  if (text.includes("vbaproject.bin") || text.includes("externallink") || text.includes("oleobject") || text.includes("/embeddings/") || text.includes("oleobject")) {
    throw fail("ooxml-macro");
  }
  if (ext === "docx" && !text.includes("word/")) throw fail("ooxml-mismatch");
  if (ext === "xlsx" && !text.includes("xl/")) throw fail("ooxml-mismatch");
  if (ext === "pptx" && !text.includes("ppt/")) throw fail("ooxml-mismatch");
}

function looksLikeText(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  if (sample.includes(0)) return false;
  if (dangerousMagic(sample) || looksLikeHtml(sample) || archiveMagic(sample) || oleMagic(sample)) return false;
  return true;
}

export function inspectName(filename) {
  const ext = extensionOf(filename);
  if (!ext || BLOCKED_EXT.has(ext) || !ALLOWED[ext]) throw fail("extension");
  return { ext, kind: ALLOWED[ext].kind, contentType: ALLOWED[ext].type };
}

export function inspectUpload({ filename, bytes, declaredType } = {}) {
  const named = inspectName(filename);
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (!buffer.length) throw fail("empty");
  if (dangerousMagic(buffer) || looksLikeHtml(buffer) || archiveMagic(buffer) || oleMagic(buffer)) throw fail("content");
  if (buffer.length > LIMITS[named.kind]) {
    const error = new Error(
      named.kind === "photo" ? "Photos can be at most 5 MB"
        : named.kind === "video" ? "Videos can be at most 50 MB"
          : named.kind === "audio" ? "Audio can be at most 20 MB"
            : "Documents can be at most 20 MB"
    );
    error.status = 400;
    throw error;
  }

  let sniffed = sniffAllowed(buffer);
  if (named.ext === "txt" || named.ext === "csv") {
    if (!looksLikeText(buffer)) throw fail("text");
    sniffed = named.contentType;
  } else if (named.ext === "docx" || named.ext === "xlsx" || named.ext === "pptx") {
    if (sniffed !== "application/zip") throw fail("ooxml");
    inspectOoxml(buffer, named.ext);
    sniffed = named.contentType;
  } else if (named.ext === "pdf") {
    if (sniffed !== "application/pdf") throw fail("pdf");
    inspectPdf(buffer);
  } else if (!sniffed) {
    throw fail("unknown");
  }

  const expected = named.contentType;
  const declared = String(declaredType || "").split(";")[0].trim().toLowerCase();
  const normalizedDeclared = declared === "image/jpg" ? "image/jpeg" : declared === "image/heif" ? "image/heic" : declared === "audio/opus" ? "audio/ogg" : declared;
  if (sniffed !== expected && !(named.ext === "opus" && sniffed === "audio/ogg") && !(named.ext === "m4a" && sniffed === "audio/mp4")) {
    throw fail("mismatch");
  }
  if (normalizedDeclared && normalizedDeclared !== expected && !(named.ext === "opus" && (normalizedDeclared === "audio/ogg" || normalizedDeclared === "audio/opus"))) {
    throw fail("declared");
  }
  return { kind: named.kind, contentType: expected, ext: named.ext, media: isMediaKind(named.kind) };
}

export function sizeLimitMessage(kind) {
  if (kind === "photo") return "Photos can be at most 5 MB";
  if (kind === "video") return "Videos can be at most 50 MB";
  if (kind === "audio") return "Audio can be at most 20 MB";
  return "Documents can be at most 20 MB";
}
