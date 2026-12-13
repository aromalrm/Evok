type Item = { id: string; lastMessageAt: string };

/**
 * Merges a fresh first page of the feed into the cards on screen without moving the card the
 * user is looking at: new threads go right behind it, changed threads update in place, and
 * threads that left the inbox elsewhere (e.g. archived in Gmail) disappear.
 */
export function mergeFeed<T extends Item>(current: T[], fresh: T[], freshIsComplete: boolean): T[] {
  const freshById = new Map(fresh.map((i) => [i.id, i]));
  const oldestFresh = fresh.length ? fresh[fresh.length - 1].lastMessageAt : null;
  const [top, ...rest] = current;

  // An item is "covered" by the fresh page if it is at least as new as the page's oldest item.
  const covered = (i: T) => freshIsComplete || (oldestFresh !== null && i.lastMessageAt >= oldestFresh);
  const kept = rest.filter((i) => freshById.has(i.id) || !covered(i)).map((i) => freshById.get(i.id) ?? i);
  const known = new Set(current.map((i) => i.id));
  const added = fresh.filter((i) => !known.has(i.id));

  if (!top) return added;
  return [freshById.get(top.id) ?? top, ...added, ...kept];
}
