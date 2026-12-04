import { createApp } from './app.js';

const { app, config, db } = createApp();
const server = app.listen(config.port, () => console.log(`Retail CRM listening on http://localhost:${config.port} (${config.env})`));
const stop = () => { server.close(() => { db.close(); process.exit(0); }); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
