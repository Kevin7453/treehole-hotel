import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const htmlPath = path.join(root, 'public', 'index.html');
const jsPath = path.join(root, 'public', 'app.js');
const outPath = path.join(root, 'offline.html');

const html = fs.readFileSync(htmlPath, 'utf8');
const js = fs.readFileSync(jsPath, 'utf8');
const marker = '<script src="./app.js" defer></script>';
if (!html.includes(marker)) throw new Error('public/index.html does not contain the app.js script tag');
const output = html.replace(marker, '<script>\n' + js + '\n</script>');
fs.writeFileSync(outPath, output, 'utf8');
console.log(`Built ${outPath} (${output.length} bytes)`);
