// The address a typed name stands for, or null. Same rule as the server.
export function cleanName(typed) {
  const name = String(typed ?? '').trim().toLowerCase().replace(/\s+/g, '-');
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(name) && !/^[0-9a-f]{32}$/.test(name) ? name : null;
}
