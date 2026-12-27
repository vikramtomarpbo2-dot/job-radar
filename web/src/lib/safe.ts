/** Small checks for values that come from outside: job sites, forms, and requests. */

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** A link from a job site, when it is a normal web address; never javascript:, data: and the like. */
export function safeUrl(url: unknown): string | undefined {
  try {
    const u = new URL(String(url ?? ""));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** One email address and nothing else: no second recipient, no name, no header lines. */
export function oneEmail(v: unknown): string {
  const s = String(v ?? "").trim();
  return s.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(s) ? s : "";
}

/** One line of text, at most max characters. */
export const oneLine = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim().slice(0, max);

/** A file name that is safe in a mail, a download header and on disk; always ends in .pdf. */
export function pdfName(v: unknown): string {
  const base = oneLine(v, 200).replace(/[\\/:*?"<>|;]+/g, " ").replace(/\.pdf$/i, "").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").slice(0, 80).trim();
  return `${base || "CV"}.pdf`;
}

/** True when the bytes really are a PDF (browsers and scripts can claim any file type). */
export const isPdf = (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 1024)).includes("%PDF-");

/** A request another website made the browser send (form post, image, fetch), as every current browser reports it. */
export function crossSite(headers: Headers, host: string): boolean {
  const site = headers.get("sec-fetch-site");
  if (site) return site === "cross-site" || site === "same-site"; // amplify.app is shared: another app there is not this one
  const origin = headers.get("origin");
  if (!origin) return false; // not a browser
  try { return new URL(origin).host !== host; } catch { return true; }
}
