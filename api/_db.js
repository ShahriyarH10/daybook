import { neon } from '@neondatabase/serverless';

let impl;
export const setSql = fn => { impl = fn; };
// Tagged template returning rows. Connects on first use so tests can swap it out.
export const sql = (strings, ...values) => (impl ??= neon(process.env.DATABASE_URL))(strings, ...values);
