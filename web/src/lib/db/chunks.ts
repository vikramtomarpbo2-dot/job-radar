/** AWS's firewall in front of the database refuses query strings over 2 KB, so long id lists go in parts. */
export function chunks<T>(items: T[], size = 30): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
