const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}]/gu;
const BREAKS = /\r\n?|[\u2028\u2029\u0085\v\f]/g;

export function clean(value, max = 4000) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const text = String(value)
    .slice(0, max * 2)
    .replace(BREAKS, "\n")
    .replace(HIDDEN, (char) => (char === "\n" || char === "\t" ? char : ""));
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

export function oneLine(value, max = 256) {
  return clean(value, max).replace(/\s+/g, " ").trim();
}

export function redact(value) {
  return String(value).replace(
    /\b(lin_(api|oauth)_|gh[pousr]_|github_pat_|Bearer\s+)[A-Za-z0-9._-]+/g,
    "[hidden]",
  );
}

export function detailOf(value) {
  return oneLine(redact(value), 200);
}

export function webAddress(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > 500 || /[\s\p{Cc}\p{Cf}]/u.test(text)) return "";
  if (!URL.canParse(text)) return "";
  const url = new URL(text);
  const plain = url.protocol === "https:" && !url.username && !url.password;
  return plain ? url.href : "";
}

const UNSEEN = /<!--[\s\S]*?-->|[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu;

export function visible(value) {
  if (typeof value === "string") {
    return value.replace(UNSEEN, "").replaceAll("<!--", "[hidden comment]");
  }
  if (Array.isArray(value)) return value.map(visible);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, visible(item)]),
  );
}
