const MaxSide = 1280;
const MaxBytes = 760 * 1024;
const MaxTextChars = 120000;

const TextExtensions = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|m?js|cjs|tsx?|jsx|py|rb|php|java|kt|swift|c|h|cpp|hpp|cc|cs|go|rs|luau?|sh|ps1|bat|sql|html?|css|scss|vue|svelte|r|dart|scala|pl|tex)$/i;

export function IsImage(file) {
  return file.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp|gif)$/i.test(file.name);
}

export function IsText(file) {
  return file.type.startsWith("text/") || /json|xml|javascript|yaml|x-sh|sql/.test(file.type) || TextExtensions.test(file.name);
}

async function Decode(file) {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {}
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();
    return image;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function SourceToDataUrl(source, width, height) {
  const scale = Math.min(1, MaxSide / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, w, h);
  context.drawImage(source, 0, 0, w, h);
  let quality = 0.86;
  let url = canvas.toDataURL("image/jpeg", quality);
  while (url.length * 0.75 > MaxBytes && quality > 0.35) {
    quality -= 0.1;
    url = canvas.toDataURL("image/jpeg", quality);
  }
  canvas.width = canvas.height = 0;
  return url;
}

export async function ImageFileToDataUrl(file) {
  let source;
  try {
    source = await Decode(file);
  } catch {
    throw new Error(`${file.name || "This image"} could not be opened. Try a JPEG or PNG.`);
  }
  const width = source.width || source.naturalWidth;
  const height = source.height || source.naturalHeight;
  const url = SourceToDataUrl(source, width, height);
  if (source.close) source.close();
  return url;
}

export async function ReadTextFile(file) {
  if (file.size > 2 * 1024 * 1024) throw new Error(`${file.name} is too large. Text files up to 2 MB are supported.`);
  let text = await file.text();
  if (/\u0000/.test(text.slice(0, 4000))) throw new Error(`${file.name} does not look like a text file.`);
  let truncated = false;
  if (text.length > MaxTextChars) {
    text = text.slice(0, MaxTextChars);
    truncated = true;
  }
  return { name: file.name, size: file.size, text, truncated };
}
