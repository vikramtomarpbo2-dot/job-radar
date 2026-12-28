import A from "./keywords.json";
import type { TailoredCv } from "./types";

/** How a CV does in an applicant tracking system: which of the words a posting asks for it contains. The same words and rules
 *  as the scanner (radar/keywords.py). */
const RX = Object.entries(A.terms).map(([name, rx]) => ({ name, rx: new RegExp(rx, "i"), all: new RegExp(rx, "gi") }));
const BY_NAME = new Map(RX.map((x) => [x.name, x.rx]));
export type AtsReport = { score: number; have: string[]; missing: string[] };

export const shows = (text: string, term: string) => BY_NAME.get(term)?.test(text) ?? text.toLowerCase().includes(term.toLowerCase());

/** What the posting asks for, the words it repeats first. */
export function wanted(posting: string, most = 14): string[] {
  const found = RX.filter((x) => x.rx.test(posting))
    .map((x) => ({ name: x.name, n: posting.match(x.all)?.length ?? 0, at: posting.search(x.rx) }))
    .sort((a, b) => b.n - a.n || a.at - b.at).map((x) => x.name);
  const drop = new Set(A.says_it_all.filter(([better]) => found.includes(better)).map(([, plain]) => plain));
  return found.filter((x) => !drop.has(x)).slice(0, most);
}

function cvWords(cv: TailoredCv): string {
  return [cv.headline, cv.summary, (cv.skills ?? []).join(", "), ...(cv.certifications ?? []),
    ...(cv.experience ?? []).flatMap((e) => [e.role, ...e.bullets]), ...(cv.projects ?? []).flatMap((p) => [p.name, ...p.bullets])].join("\n");
}

/** null when the posting names too little to compare. */
export function atsReport(cv: TailoredCv, ask: string[]): AtsReport | null {
  if (ask.length < 3) return null;
  const text = cvWords(cv), have = ask.filter((x) => shows(text, x));
  return { score: Math.round((100 * have.length) / ask.length), have, missing: ask.filter((x) => !have.includes(x)) };
}
