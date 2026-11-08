/** Turns free-text pay ("OMR 700-1,000/month", "~INR 6-9 LPA", "$45k a year") into a monthly range. */
export type Pay = { currency: string; low: number; high: number; monthlyOmr: number };

// Approximate value of one unit in Omani rials. Gulf currencies are pegged to the dollar; others drift, so treat as rough.
export const TO_OMR: Record<string, number> = {
  OMR: 1, USD: 0.3845, AED: 0.1047, SAR: 0.1025, QAR: 0.1056, BHD: 1.0227, KWD: 1.25, INR: 0.0044, EUR: 0.43, GBP: 0.51,
};
const CURRENCY: [string, RegExp][] = [
  ["OMR", /\bOMR\b|\bR\.?O\.?\b|omani\s*rial/i], ["AED", /\bAED\b|dirham|\bDhs?\b/i], ["SAR", /\bSAR\b|saudi\s*riyal|\bSR\b/i],
  ["QAR", /\bQAR\b|qatari\s*riyal|\bQR\b/i], ["BHD", /\bBHD\b|\bBD\b/i], ["KWD", /\bKWD\b|\bKD\b/i],
  ["INR", /\bINR\b|₹|\bRs\.?|\blakhs?\b|\bLPA\b/i], ["EUR", /\bEUR\b|€/], ["GBP", /\bGBP\b|£/], ["USD", /\bUSD\b|\$/],
];
const DEFAULT_CURRENCY: Record<string, string> = {
  Oman: "OMR", India: "INR", UAE: "AED", "Saudi Arabia": "SAR", Qatar: "QAR", Bahrain: "BHD", Kuwait: "KWD",
};

export function parsePay(text: string | null | undefined, country?: string | null): Pay | null {
  if (!text) return null;
  const t = text.replace(/–|—/g, "-");
  const currency = CURRENCY.find(([, re]) => re.test(t))?.[0] ?? (country ? DEFAULT_CURRENCY[country] : undefined);
  if (!currency || !TO_OMR[currency]) return null;

  const nums: { v: number; mult: number | null }[] = [];
  for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k\b|lakhs?|lacs?|lpa|l\b|cr\b|crores?)?/gi)) {
    const v = parseFloat(m[1].replace(/,/g, ""));
    if (!isFinite(v) || v === 0) continue;
    const s = (m[2] ?? "").toLowerCase();
    nums.push({ v, mult: s === "k" ? 1e3 : /^(lakh|lac|lpa|l)/.test(s) ? 1e5 : /^(cr|crore)/.test(s) ? 1e7 : null });
  }
  if (!nums.length) return null;
  const shared = nums.find((n) => n.mult)?.mult ?? 1;
  const values = nums.map((n) => n.v * (n.mult ?? (n.v < 1000 && shared > 1 ? shared : 1))).filter((v) => v >= 1).slice(0, 2);
  if (!values.length) return null;
  let [low, high] = [Math.min(...values), Math.max(...values)];

  let perMonth: number;
  if (/hour|\/\s*hr|per\s*hr/i.test(t)) perMonth = 176;
  else if (/week/i.test(t)) perMonth = 4.33;
  else if (/day|daily/i.test(t)) perMonth = 22;
  else if (/month|\/\s*mo\b|monthly|\bp\.?m\.?\b/i.test(t)) perMonth = 1;
  else if (/year|annum|annual|\/\s*yr|\bp\.?a\.?\b|lpa|ctc/i.test(t)) perMonth = 1 / 12;
  else perMonth = (currency === "INR" && high >= 2e5) || (["USD", "EUR", "GBP"].includes(currency) && high >= 15000) ? 1 / 12 : 1;
  low *= perMonth; high *= perMonth;

  const monthlyOmr = ((low + high) / 2) * TO_OMR[currency];
  if (monthlyOmr < 30 || monthlyOmr > 40000) return null; // not a salary
  return { currency, low, high, monthlyOmr };
}

/** "OMR 700–1,000/mo", or "₹6–9 LPA" for rupees (how Indian offers are quoted). */
export function fmtRange(low: number, high: number, currency: string): string {
  if (currency === "INR") {
    const l = (v: number) => { const x = (v * 12) / 1e5; return x < 10 ? x.toFixed(1).replace(/\.0$/, "") : String(Math.round(x)); };
    return low === high ? `₹${l(low)} LPA` : `₹${l(low)}–${l(high)} LPA`;
  }
  const n = (v: number) => (v >= 10000 ? `${Math.round(v / 1000)}k` : Math.round(v).toLocaleString("en-US"));
  return `${currency} ${low === high ? n(low) : `${n(low)}–${n(high)}`}/mo`;
}

export const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
