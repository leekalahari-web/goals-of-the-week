// Builds public/index.html from src/index.template.html with the current public/data.json baked in,
// so the page shows today's data instantly and still works where data.json can't be fetched.
import { readFile, writeFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const tpl = await readFile(new URL('src/index.template.html', root), 'utf8');
const data = JSON.parse(await readFile(new URL('public/data.json', root), 'utf8'));
const seed = JSON.stringify(data).replace(/</g, '\\u003c');
await writeFile(new URL('public/index.html', root), tpl.replace('__SEED__', () => seed));
console.log('Built public/index.html');
