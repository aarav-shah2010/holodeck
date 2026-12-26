import { buildSense } from '../src/server/sense.ts';
buildSense().then(() => console.log('The tracking and speech helper is ready.'), (e) => { console.error(e.message); process.exit(1); });
