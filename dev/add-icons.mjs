// Usage: node dev/add-icons.mjs name1 name2 ...   (Phosphor names; "name:bold" for the bold weight)
// Inserts Phosphor bold-weight paths into js/icons.js's P table (skips names already present).
// Phosphor SVGs are cached at ~/Desktop/Projects/.phosphor/{fill,bold} (from npm @phosphor-icons/core 2.1.1, MIT).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const root = path.join(os.homedir(), 'Desktop/Projects/.phosphor');
const file = new URL('../js/icons.js', import.meta.url);
let src = fs.readFileSync(file, 'utf8');
const marker = "\n};\nconst SLASH";
const add = [];
for (const arg of process.argv.slice(2)) {
  const [name, weight = 'bold'] = arg.split(':');
  if (src.includes(`  '${name}': '`)) { console.log('have', name); continue; }
  const f = path.join(root, weight, weight === 'regular' ? `${name}.svg` : `${name}-${weight}.svg`);
  if (!fs.existsSync(f)) { console.log('MISSING', name); continue; }
  const svg = fs.readFileSync(f, 'utf8');
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<rect width="256" height="256" fill="none"\/>/, '').trim();
  add.push(`  '${name}': '${inner.replace(/'/g, "\\'")}',`);
  console.log('add', name);
}
if (add.length) { src = src.replace(marker, '\n' + add.join('\n') + marker); fs.writeFileSync(file, src); }
