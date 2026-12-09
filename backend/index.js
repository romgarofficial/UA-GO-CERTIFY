import { createApp } from './app.js';
import { getConfig } from './config.js';
import { connectDb } from './db.js';

const port = Number(process.env.PORT || 3001);
getConfig();
await connectDb();
createApp().listen(port, () => console.log(`GO CERTIFY API listening on port ${port}`));
