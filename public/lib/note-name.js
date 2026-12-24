// Addresses the sites use themselves, now or perhaps later. A note there would be out of reach.
const RESERVED = new Set('new n notes s api lib vendor move index note planner classic tasks journal unlock login settings help about'.split(' '));
export const isReserved = name => RESERVED.has(name);

// A typed name as it would appear in an address
export const tidyName = typed => String(typed ?? '').trim().toLowerCase().replace(/\s+/g, '-');

// The address a typed name stands for, or null. Same rule as the server.
export function cleanName(typed) {
  const name = tidyName(typed);
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(name) && !/^[0-9a-f]{32}$/.test(name) && !isReserved(name) ? name : null;
}
