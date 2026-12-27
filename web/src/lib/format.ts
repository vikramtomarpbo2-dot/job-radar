export const TZ = "Asia/Muscat";

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: TZ });
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ });
}

export function greeting(): string {
  const h = Number(new Date().toLocaleString("en-GB", { hour: "numeric", hour12: false, timeZone: TZ }));
  if (h < 5) return "Working late";
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

export function scoreTone(score: number | null | undefined): string {
  if (score == null) return "var(--faint)";
  if (score >= 75) return "var(--good)";
  if (score >= 50) return "var(--amber)";
  return "var(--rose)";
}

export function scoreWord(score: number | null | undefined): string {
  if (score == null) return "Not scored";
  if (score >= 85) return "Excellent fit";
  if (score >= 75) return "Strong fit";
  if (score >= 60) return "Good fit";
  if (score >= 50) return "Partial fit";
  return "Weak fit";
}

const FLAGS: Record<string, string> = {
  Oman: "🇴🇲", India: "🇮🇳", UAE: "🇦🇪", "United Arab Emirates": "🇦🇪", "Saudi Arabia": "🇸🇦", Qatar: "🇶🇦", Kuwait: "🇰🇼", Bahrain: "🇧🇭",
};
export function flagOf(country: string | null | undefined): string {
  return (country && FLAGS[country]) || "🌐";
}

export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

export function recruiterSearchUrl(company: string): string {
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company} HR recruiter`)}`;
}

export function gmailComposeUrl(to: string, subject: string, body: string): string {
  const p = new URLSearchParams({ view: "cm", fs: "1", to, su: subject, body });
  return `https://mail.google.com/mail/?${p.toString()}`;
}

const MOBILE = /^(?:91[6-9]\d{9}|968[79]\d{7}|9715\d{8}|9665\d{8}|974[3567]\d{7}|965[569]\d{7}|973[36]\d{7})$/;

/** A WhatsApp chat with a mobile number and a message ready; null for a landline (same rule as mobile() in radar/process.py). */
export function whatsappUrl(phone: string, text: string): string | null {
  const n = phone.replace(/\D/g, "").replace(/^0+/, "");
  const full = MOBILE.test(n) ? n : /^[6-9]\d{9}$/.test(n) ? `91${n}` : "";
  return full ? `https://wa.me/${full}?text=${encodeURIComponent(text)}` : null;
}

/** 917000012345 is +91 70000 12345 (same as pretty_phone() in radar/process.py). */
export function prettyPhone(n: string): string {
  const code = MOBILE.test(n) ? (n.startsWith("91") && n.length === 12 ? "91" : n.slice(0, 3)) : "";
  if (!code) return n;
  const rest = n.slice(code.length), half = rest.length === 10 ? 5 : 4;
  return `+${code} ${rest.slice(0, -half)} ${rest.slice(-half)}`;
}

/** 25637 is 25,637. */
export const num = (n: number) => n.toLocaleString("en-US");

/** A moment that is still to come. */
export const isAhead = (iso: string | null | undefined) => Boolean(iso && Date.parse(iso) > Date.now());
