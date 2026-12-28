import F from "./fields.json";

/** Which jobs are worth applying to: the same rules as the scanner (radar/fields.py), from the same word lists. */
export const NOT_YOURS = "Needs another field or degree";
export const OPEN = "Open to any graduate";

type Lists = { [K in keyof typeof F as (typeof F)[K] extends string[] ? K : never]: string[] };
const rx = (k: keyof Lists, flags = "i") => new RegExp((F as Lists)[k].join("|"), flags);
const RX = {
  data: rx("data"), mechanical: rx("mechanical"), business: rx("business"), notConsulting: rx("not_consulting"),
  okWithYours: rx("ok_with_yours"), okWithMechanical: rx("ok_with_mechanical"), femaleTitle: rx("female_title"), male: rx("male"),
  femaleText: rx("female_text"), nationalsTitle: rx("nationals_title"), nationalsText: rx("nationals_text"),
  focus: rx("focus"), unwanted: rx("unwanted"), unlessAnalyst: rx("unwanted_unless_analyst"), analyst: rx("analyst"),
  anyGraduate: rx("any_graduate"), freshersOk: rx("freshers_ok"), otherDegree: rx("other_degree"), yourDegree: rx("your_degree"),
};

export type FieldJob = { title: string; description?: string | null; flags?: string[] | null; ai_score?: number | null; nationality_restricted?: boolean | null };

function yours(title: string) {
  // "Associate Consultant - Real Estate" sells houses; "Business Analyst - Insurance" and "Insurance Operations Executive" are your work
  const otherConsulting = title.toLowerCase().includes("consult") && RX.notConsulting.test(title) && !RX.analyst.test(title);
  return RX.data.test(title) || RX.mechanical.test(title) || (RX.business.test(title) && !otherConsulting);
}

/** A line of work you leave out: sales, telecalling, freight, logistics, stores. "Logistics Analyst" and "Sales MIS" are fine. */
function unwanted(title: string) {
  return RX.unwanted.test(title) || (RX.unlessAnalyst.test(title) && !RX.analyst.test(title));
}

/** One of the roles to go for first: business analyst, consultant, operations, process improvement, project coordinator... */
export function focus(title: string) {
  return RX.focus.test(title) && yours(title) && !needsOther(title) && !unwanted(title);
}

function restricted(title: string, description: string) {
  const d = description.slice(0, 3000);
  return (RX.femaleTitle.test(title) && !RX.male.test(title)) || RX.femaleText.test(d) || RX.nationalsTitle.test(title) || RX.nationalsText.test(d);
}

function needsOther(title: string) {
  const mechanical = title.toLowerCase().includes("mechanical"), mine = yours(title);
  for (const [word] of title.matchAll(rx("needs_other", "gi"))) {
    if (mine && RX.okWithYours.test(word)) continue;
    if (mechanical && RX.okWithMechanical.test(word)) continue;
    return true;
  }
  return false;
}

function openToAny(title: string, description: string) {
  const text = `${title}\n${description.slice(0, 3500)}`;
  return RX.anyGraduate.test(text) || (RX.freshersOk.test(text) && !(RX.otherDegree.test(text) && !RX.yourDegree.test(text)));
}

/** "own": one of your fields. "open": entry-level, any graduate may apply. "other": not your field. "never": another
 *  degree, a licence, a line of work you leave out, or limited to women or nationals. */
export function verdict(j: FieldJob): "own" | "open" | "other" | "never" {
  const title = j.title ?? "", description = j.description ?? "", flags = j.flags ?? [];
  if (j.nationality_restricted || restricted(title, description) || flags.includes(NOT_YOURS) || needsOther(title) || unwanted(title)) return "never";
  if (yours(title) || (j.ai_score ?? 0) >= F.strong) return "own";
  return flags.includes(OPEN) || openToAny(title, description) ? "open" : "other";
}

/** For sorting jobs of yours: the AI's score, with the roles to go for first ahead of the others and India ahead of abroad. */
export function priority(j: FieldJob & { country?: string | null }) {
  return (j.ai_score ?? 0) + (focus(j.title ?? "") ? 15 : 0) - ((j.country || "India") !== "India" ? 20 : 0);
}

/** Yours to apply to, and rated high enough by the AI. Unscored jobs wait. */
export function worthApplying(j: FieldJob): "own" | "open" | null {
  const kind = verdict(j);
  if ((kind !== "own" && kind !== "open") || j.ai_score == null) return null;
  return j.ai_score >= (kind === "own" ? F.min_own : F.min_open) ? kind : null;
}
