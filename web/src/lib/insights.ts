/** Most common missing requirements across relevant jobs, case-insensitive. */
export function topGaps(jobs: { missing_skills: string[] | null }[], limit = 10) {
  const counts = new Map<string, { name: string; n: number }>();
  for (const j of jobs) {
    for (const raw of new Set((j.missing_skills ?? []).map((s) => s.trim()).filter(Boolean))) {
      const key = raw.toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "");
      const cur = counts.get(key);
      if (cur) cur.n++; else counts.set(key, { name: raw, n: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.n - a.n).slice(0, limit);
}
