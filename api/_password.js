// Why this can't be the owner's password, or null if it can
export function passwordProblem(password) {
  if (typeof password !== 'string' || [...password].length < 8) return 'Use at least 8 characters';
  if (password.length > 1024) return 'That password is too long';
  if (/^[\p{N}\s]+$/u.test(password)) return 'Add a letter or a symbol';
  return null;
}
