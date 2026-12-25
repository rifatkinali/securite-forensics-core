// Join a page, the tools and the core into one file. Usage: node web/build.mjs > docs/index.html     or     node web/build.mjs list > docs/ship-list.html
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NEEDED } from '../tools/vdr.mjs';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');
const id = path => relative(root, path).replaceAll('\\', '/');
const pairs = (list, to) => list.split(',').map(s => s.trim()).filter(Boolean).map(s => s.split(/\s+as\s+/)).map(([a, b]) => to(a, b ?? a)).join(', ');

// Turn one module into a function. Only the import and export lines change.
function convert(path, add) {
  const names = [], target = from => {
    const to = from.startsWith('node:') ? join(here, 'shim.mjs') : join(dirname(path), from);
    add(to);
    return `$get(${JSON.stringify(id(to))})`;
  };
  let text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
    .replace(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)';/gm, (_, list, from) => `const { ${pairs(list, (a, b) => (a === b ? a : `${a}: ${b}`))} } = ${target(from)};`)
    .replace(/^export\s*\*\s*from\s*'([^']+)';/gm, (_, from) => `Object.assign($out, ${target(from)});`)
    .replace(/^export\s*\{([^}]*)\}\s*from\s*'([^']+)';/gm, (_, list, from) => `{ const $m = ${target(from)}; Object.assign($out, { ${pairs(list, (a, b) => `${b}: $m.${a}`)} }); }`)
    .replace(/^export\s*\{([^}]*)\};/gm, (_, list) => { names.push(pairs(list, (a, b) => `${b}: ${a}`)); return ''; })
    .replace(/^export (?=(?:async )?(?:function\*?|const|class) ([\w$]+))/gm, (_, name) => { names.push(name); return ''; })
    .replace(/^await (?=command\()/gm, '').replaceAll('import.meta.url', "''");
  if (path !== join(here, 'shim.mjs') && /\bBuffer\b/.test(text)) text = `const { Buffer } = ${target('node:buffer')};\n${text}`;
  if (/^(import|export|await)\b/m.test(text) || text.includes('import.meta')) throw Error('Unsupported module syntax in ' + id(path));
  return `$modules[${JSON.stringify(id(path))}] = ($out, $get) => {\n${text}\nObject.assign($out, { ${names.join(', ')} });\n};\n`;
}

export function engine(entry = 'engine.mjs') {
  const seen = new Set(), queue = [], add = path => { if (!seen.has(path)) { seen.add(path); queue.push(path); } };
  add(join(here, entry));
  let text = "'use strict';\nconst process = { argv: [] }, $modules = {}, $done = {};\n"
    + 'const $load = name => { if (!$done[name]) { $done[name] = {}; $modules[name]($done[name], $load); } return $done[name]; };\n';
  while (queue.length) text += convert(queue.shift(), add);
  return entry === 'engine.mjs' ? text + "$load('web/engine.mjs');\n" : text;
}
export function page(name) {
  const code = name ? engine(name + '.mjs') : engine(), template = readFileSync(join(here, (name ?? 'page') + '.html'), 'utf8').replaceAll('\r\n', '\n');
  if (/<\/script|<!--/i.test(code)) throw Error('The code would end its own script element.');
  return template.replace('/* ENGINE */', () => code).replace('/* NEEDED */', () => String(NEEDED));
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.stdout.write(page(process.argv[2]));
