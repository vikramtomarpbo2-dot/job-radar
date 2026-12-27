const ID = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const LINK = /\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]*\)/g;
const IN_BRACKETS = new RegExp(`\\s*[([][^()[\\]]{0,20}${ID}[^()[\\]]*[)\\]]`, "gi");
const LOOSE = new RegExp(`\\s*(?:\\bid:?\\s*)?(?:/jobs/)?${ID}`, "gi");

/** A chat answer as people read it: no Markdown signs, job ids or paths (the links are buttons under it). */
export function plain(text: string) {
  return text.replace(LINK, "$1").replace(IN_BRACKETS, "").replace(LOOSE, "").replace(/\*\*|__|`/g, "").replace(/^[ \t]*[*-][ \t]+/gm, "• ").trim();
}
