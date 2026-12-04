import { createApp } from './app.js';

import { seed } from './seed.js';

const { app, config, db } = createApp();

// Demo hosting on a disposable filesystem: if the database is empty and SEED_DEMO=true, load the demo data
// so the site always opens with something to look at. Never set this for real data.
if (process.env.SEED_DEMO === 'true' && db.prepare('SELECT COUNT(*) n FROM users').get().n === 0) {
  await seed(db, config.scryptN);
  console.log('Empty database: demo data loaded (SEED_DEMO=true).');
}

const server = app.listen(config.port, () => console.log(`Retail CRM listening on http://localhost:${config.port} (${config.env})`));
const stop = () => { server.close(() => { db.close(); process.exit(0); }); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
