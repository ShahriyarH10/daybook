# Change the owner password from the app: design

**Why.** The owner finds the 12-character password too long to type, and changing it today
needs the terminal, Vercel and a redeploy.

**Goals.**
- A key icon next to Lock, in both task views, opens: current password, new password, new password again.
- New password: at least 8 characters, not only numbers.
- Takes effect immediately, with no Vercel change or redeploy.
- This device stays unlocked. Other devices are asked for the new password on their next request.
- A wrong current password counts toward the existing 10 tries per 15 minutes.
- A forgotten password can be reset to the one in `OWNER_PASSWORD_HASH`.

**Non-goals.** Email recovery. Changes to notes or note passwords.

**Anti-goals.** Any error that opens private data. A reset that lets a signed-out device back in.

**Approaches.**
- **Hash in the database, overriding the Vercel setting (chosen).** Immediate. One small table and one extra query per private request.
- Rewrite the Vercel setting through Vercel's API. Needs a powerful token in the app and a redeploy per change.

**Constraints.** `OWNER_PASSWORD_HASH` must still exist or everything stays locked. Cookies are signed
with the hash plus a version number that increases on every change and every reset. With no row in
the table, cookies are signed exactly as today, so deploying this signs nobody out.

**Left to the builder.** Wording and styling, matching the password page.
