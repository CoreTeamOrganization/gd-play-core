// What a GD tool remembers about each game between runs, on this computer only:
//   ~/.gd-tools/<tool>-memory/<pkg>.json   (tool: qa, probe, analytics)
//   learned   what Claude found out about playing it (controls, what fills a bar, what unlocks later), from "learn"
//   notBugs   things the tester said are not bugs (QA), so the next run does not log them again
// The next run of the same game gets these as a block in Claude's instructions. claude -p itself forgets everything.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX = 40;
const same = (a, b) => String(a).toLowerCase().replace(/\W+/g, ' ').trim() === String(b).toLowerCase().replace(/\W+/g, ' ').trim();
const today = () => new Date().toISOString().slice(0, 10);

export function memoryFor(tool) {
  const DIR = path.join(process.env.GD_TOOLS_DIR || path.join(os.homedir(), '.gd-tools'), `${tool}-memory`);
  const file = pkg => path.join(DIR, `${String(pkg).replace(/[^\w.-]/g, '_')}.json`);

  function readMemory(pkg) {
    let m = null;
    try { m = JSON.parse(fs.readFileSync(file(pkg), 'utf8')); } catch {}
    return { learned: [], notBugs: [], ...(m || {}) };
  }
  function save(pkg, fn) {
    if (!pkg) return;
    const m = readMemory(pkg);
    fn(m);
    m.learned = m.learned.slice(-MAX);
    m.notBugs = m.notBugs.slice(-MAX);
    m.updated = new Date().toISOString();
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(`${file(pkg)}.part`, JSON.stringify(m, null, 2));
    fs.renameSync(`${file(pkg)}.part`, file(pkg));
  }

  // items: strings or { text } (newest kept when the list is full).
  function rememberLearned(pkg, items, version) {
    const list = (items || []).map(x => String(x?.text ?? x).trim()).filter(Boolean);
    if (!list.length) return;
    save(pkg, m => {
      for (const text of list) {
        m.learned = m.learned.filter(x => !same(x.text, text));
        m.learned.push({ text: text.slice(0, 300), version: version || null, at: today() });
      }
    });
  }
  function rememberNotBug(pkg, bug, why, version) {
    save(pkg, m => {
      m.notBugs = m.notBugs.filter(x => !same(x.title, bug.title));
      m.notBugs.push({ title: String(bug.title).slice(0, 200), why: String(why || '').slice(0, 300), version: version || null, at: today() });
    });
  }
  const forgetNotBug = (pkg, title) => save(pkg, m => { m.notBugs = m.notBugs.filter(x => !same(x.title, title)); });

  // The block for Claude's instructions, or ''.
  function memoryBlock(pkg) {
    const m = readMemory(pkg);
    if (!m.learned.length && !m.notBugs.length) return '';
    const out = ['# What earlier runs of this game learned (on this computer)', ''];
    if (m.learned.length) {
      out.push('How to play it, found out in earlier runs, oldest first. Start from this instead of finding it out again, but check',
        'it: a new version can change things. When two lines disagree, the LATER one wins (it was learned after). When',
        'something here turned out wrong, learn the right way.');
      for (const x of m.learned) out.push(`- ${x.at ? `(${x.at}${x.version ? `, v${x.version}` : ''}) ` : ''}${x.text}`);
      out.push('');
    }
    if (m.notBugs.length) {
      out.push('The tester said these are NOT bugs. Do not log them again (log it only if it is clearly worse than this):');
      for (const x of m.notBugs) out.push(`- ${x.title}${x.why ? ` (tester: ${x.why})` : ''}`);
      out.push('');
    }
    return out.join('\n') + '\n';
  }

  return { readMemory, rememberLearned, rememberNotBug, forgetNotBug, memoryBlock };
}
