// Puts gd-play-core into a GD tool:  node ../gd-play-core/tool/sync.mjs ../gd-qa-autopilot
//   core-bundled/          a copy of the core (src/, core.json), used when a newer one was not downloaded (offline)
//   src/play-core.js       the loader (tool/core-loader.js)
//   the tool's shim files  listed in the tool's play-core.json: { "tool": "qa", "shims": { "src/device.js": "android.js" } }
//                          each re-exports a core module, so the tool's code keeps importing './device.js' as before.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const toolDir = path.resolve(process.argv[2] || '');
const cfgFile = path.join(toolDir, 'play-core.json');
if (!fs.existsSync(cfgFile)) { console.error(`No play-core.json in ${toolDir}`); process.exit(1); }
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));

const bundled = path.join(toolDir, 'core-bundled');
fs.rmSync(bundled, { recursive: true, force: true });
fs.cpSync(path.join(CORE, 'src'), path.join(bundled, 'src'), { recursive: true });
const core = JSON.parse(fs.readFileSync(path.join(CORE, 'core.json'), 'utf8'));
let sha = null;
try { sha = fs.readFileSync(path.join(CORE, '.git', fs.readFileSync(path.join(CORE, '.git', 'HEAD'), 'utf8').trim().replace(/^ref: /, '')), 'utf8').trim(); } catch {}
let date = null;
try { date = execFileSync('git', ['log', '-1', '--format=%cI'], { cwd: CORE }).toString().trim(); } catch {}
fs.writeFileSync(path.join(bundled, 'core.json'), JSON.stringify({ ...core, sha, date }, null, 2) + '\n');
fs.copyFileSync(path.join(CORE, 'tool', 'core-loader.js'), path.join(toolDir, 'src', 'play-core.js'));

for (const [shim, mod] of Object.entries(cfg.shims || {})) {
  const m = await import(pathToFileURL(path.join(bundled, 'src', mod)).href);
  const names = Object.keys(m).filter(n => n !== 'default').sort();
  const rel = path.relative(path.dirname(path.join(toolDir, shim)), path.join(toolDir, 'src', 'play-core.js')).replace(/\\/g, '/');
  fs.writeFileSync(path.join(toolDir, shim), `// Made by gd-play-core/tool/sync.mjs: the code is in gd-play-core/src/${mod}. Change it there, not here.
import { load } from '${rel.startsWith('.') ? rel : `./${rel}`}';
const m = await load('${mod}');
export const { ${names.join(', ')} } = m;
`);
  console.log(`${shim} -> ${mod} (${names.length} exports)`);
}
console.log(`gd-play-core ${core.version} (${sha ? sha.slice(0, 7) : 'no commit'}) copied into ${path.basename(toolDir)}`);
