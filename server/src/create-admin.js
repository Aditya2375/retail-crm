// Creates the first admin from the command line. Admins can never be created through the API.
//   ADMIN_EMAIL=you@example.com ADMIN_NAME="Your Name" ADMIN_PASSWORD='...' npm run create-admin
import { defaultConfig } from './config.js';
import { nowIso, openDb } from './db.js';
import { hashPassword } from './security.js';
import { parse, password, email } from './validation.js';
import { z } from 'zod';

const input = parse(z.object({ email, name: z.string().min(2).max(100), password }), {
  email: process.env.ADMIN_EMAIL, name: process.env.ADMIN_NAME, password: process.env.ADMIN_PASSWORD,
});
const db = openDb(defaultConfig.dbFile);
const now = nowIso();
db.prepare("INSERT INTO users (name,email,password_hash,role,active,must_change_password,created_at,updated_at) VALUES (?,?,?,'admin',1,0,?,?)")
  .run(input.name, input.email, await hashPassword(input.password, defaultConfig.scryptN), now, now);
console.log(`Admin ${input.email} created.`);
