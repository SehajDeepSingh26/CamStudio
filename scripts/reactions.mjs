// Reactions build step: checks reactions/reactions.json and bundles it (with its animations) into
// dist/reactions/. Used by scripts/build.mjs, and on its own by `npm run reactions:check`, which only
// checks and writes nothing. See reactions/README.md for the file format.
//
// If reactions/reactions.json doesn't exist, reactions/reactions.example.json is used, so a fresh
// clone builds with the two example reactions.
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';

const SRC = 'reactions';
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const FINGER_WANTS = ['up', 'down', 'any'];
const PLACEMENTS = ['full', 'center', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'near-hand'];
const LAYERS = ['front', 'behind'];
const MIME = { '.gif': 'image/gif', '.webp': 'image/webp', '.png': 'image/png', '.apng': 'image/png' };
const KNOWN_FIELDS = ['name', 'gesture', 'clip', 'seconds', 'placement', 'layer', 'size', 'holdSeconds'];
const WARN_BYTES = 5 * 1024 * 1024;
const MAX_BYTES = 20 * 1024 * 1024;

const slug = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'reaction';

/** Closest word in `options`, for "did you mean" hints. */
function closest(word, options) {
  const dist = (a, b) => {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = row[0]; row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const cur = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
      }
    }
    return row[b.length];
  };
  const best = options.map((o) => [o, dist(String(word).toLowerCase(), o)]).sort((x, y) => x[1] - y[1])[0];
  return best && best[1] <= 3 ? best[0] : null;
}

async function loadPresets() {
  const presets = JSON.parse(await readFile('src/shared/gesture-presets.json', 'utf8'));
  // The editor schema lists the same names; keep them in step (this mostly helps contributors).
  const schema = JSON.parse(await readFile(join(SRC, 'reactions.schema.json'), 'utf8'));
  const listed = schema.definitions?.preset?.enum ?? [];
  const missing = Object.keys(presets).filter((p) => !listed.includes(p));
  const extra = listed.filter((p) => !(p in presets));
  if (missing.length || extra.length) {
    throw new Error(`reactions/reactions.schema.json is out of step with src/shared/gesture-presets.json `
      + `(missing: ${missing.join(', ') || 'none'}; unknown: ${extra.join(', ') || 'none'}). Update the "preset" enum.`);
  }
  return presets;
}

/** Turns the `gesture` field into a full rule, or explains what is wrong. */
function readGesture(g, presets, where, errors) {
  if (typeof g === 'string') {
    const p = presets[g];
    if (!p) {
      const hint = closest(g, Object.keys(presets));
      errors.push(`${where}: unknown gesture "${g}"${hint ? ` (did you mean "${hint}"?)` : ''}. Ready-made gestures: ${Object.keys(presets).join(', ')}.`);
      return null;
    }
    const fingers = Object.fromEntries(FINGERS.map((f) => [f, p.fingers[f] ?? 'any']));
    return { rule: { fingers, ...(p.thumbPoints && { thumbPoints: p.thumbPoints }), ...(p.touching && { touching: p.touching }) }, label: p.label };
  }
  if (!g || typeof g !== 'object' || Array.isArray(g)) {
    errors.push(`${where}: "gesture" must be a ready-made name (e.g. "thumbs_up") or a finger rule like { "fingers": { "index": "up", ... } }.`);
    return null;
  }
  const before = errors.length;
  for (const key of Object.keys(g)) {
    if (!['fingers', 'thumbPoints', 'touching'].includes(key)) errors.push(`${where}: unknown gesture field "${key}" (allowed: fingers, thumbPoints, touching).`);
  }
  const fingers = {};
  const given = g.fingers ?? {};
  if (typeof given !== 'object' || Array.isArray(given)) errors.push(`${where}: "fingers" must be an object like { "index": "up", "pinky": "down" }.`);
  for (const f of Object.keys(given)) {
    if (!FINGERS.includes(f)) errors.push(`${where}: unknown finger "${f}"${closest(f, FINGERS) ? ` (did you mean "${closest(f, FINGERS)}"?)` : ''}. Fingers: ${FINGERS.join(', ')}.`);
  }
  for (const f of FINGERS) {
    const want = given[f] ?? 'any';
    if (!FINGER_WANTS.includes(want)) errors.push(`${where}: finger "${f}" must be "up", "down" or "any", not "${want}".`);
    fingers[f] = want;
  }
  if (g.thumbPoints !== undefined && !['up', 'down'].includes(g.thumbPoints)) errors.push(`${where}: "thumbPoints" must be "up" or "down".`);
  let touching;
  if (g.touching !== undefined) {
    const ok = Array.isArray(g.touching) && g.touching.length === 2 && g.touching.every((f) => FINGERS.includes(f)) && g.touching[0] !== g.touching[1];
    if (!ok) errors.push(`${where}: "touching" must be two different fingers, e.g. ["thumb", "index"].`);
    else touching = g.touching;
  }
  if (errors.length > before) return null;
  const strict = Object.values(fingers).filter((w) => w !== 'any').length + (g.thumbPoints ? 1 : 0) + (touching ? 2 : 0);
  if (strict < 3) {
    errors.push(`${where}: this finger rule is too loose (it would match almost any hand and fire all the time). Set at least 3 fingers to "up" or "down".`);
    return null;
  }
  const rule = { fingers, ...(g.thumbPoints && { thumbPoints: g.thumbPoints }), ...(touching && { touching }) };
  return { rule, label: describeRule(rule) };
}

/** A short description of a finger rule, e.g. "index + pinky up, middle + ring down". */
function describeRule(rule) {
  const list = (want) => FINGERS.filter((f) => rule.fingers[f] === want).join(' + ');
  const parts = [];
  if (list('up')) parts.push(`${list('up')} up`);
  if (list('down')) parts.push(`${list('down')} down`);
  if (rule.thumbPoints) parts.push(`thumb pointing ${rule.thumbPoints}`);
  if (rule.touching) parts.push(`${rule.touching.join(' + ')} touching`);
  return parts.join(', ');
}

const sameRule = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Checks the reactions file. With `outDir`, also copies the animations there and writes
 * reactions.json. Returns { file, reactions, errors, warnings }.
 */
export async function bundleReactions({ outDir = null } = {}) {
  const errors = [];
  const warnings = [];
  const userFile = join(SRC, 'reactions.json');
  const file = existsSync(userFile) ? userFile : join(SRC, 'reactions.example.json');
  const out = [];

  let presets;
  try {
    presets = await loadPresets();
  } catch (e) {
    return { file, reactions: out, errors: [e.message], warnings };
  }

  let config;
  try {
    config = JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    const msg = e.code === 'ENOENT' ? 'file not found' : e.message;
    return { file, reactions: out, errors: [`${file}: ${msg}`], warnings };
  }
  if (!config || !Array.isArray(config.reactions)) {
    return { file, reactions: out, errors: [`${file}: expected { "reactions": [ ... ] }.`], warnings };
  }

  const ids = new Map();
  config.reactions.forEach((r, i) => {
    const where = `${file} > reaction ${i + 1}${r && typeof r.name === 'string' ? ` ("${r.name}")` : ''}`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) { errors.push(`${where}: each reaction must be an object.`); return; }
    const before = errors.length;

    for (const key of Object.keys(r)) {
      if (key.startsWith('$') || key.startsWith('_')) continue; // comments
      if (!KNOWN_FIELDS.includes(key)) {
        const hint = closest(key, KNOWN_FIELDS);
        warnings.push(`${where}: unknown field "${key}" is ignored${hint ? ` (did you mean "${hint}"?)` : ''}.`);
      }
    }

    if (typeof r.name !== 'string' || !r.name.trim()) errors.push(`${where}: "name" is required.`);
    const id = typeof r.name === 'string' ? slug(r.name) : '';
    if (id && ids.has(id)) errors.push(`${where}: another reaction is already named "${ids.get(id)}". Names must be different.`);
    else if (id) ids.set(id, r.name);

    const gesture = readGesture(r.gesture, presets, where, errors);

    // The animation file, relative to reactions/.
    let clipPath = null;
    let mime = null;
    if (typeof r.clip !== 'string' || !r.clip.trim()) {
      errors.push(`${where}: "clip" is required: the file name of your GIF / WebP / APNG inside the reactions folder.`);
    } else {
      clipPath = resolve(SRC, r.clip);
      mime = MIME[extname(clipPath).toLowerCase()];
      if (relative(resolve(SRC), clipPath).startsWith('..')) {
        errors.push(`${where}: "clip" must be inside the reactions folder.`);
      } else if (!mime) {
        errors.push(`${where}: "${r.clip}" is not a supported animation. Use .gif, .webp or .png/.apng `
          + `(for an MP4 or other video, see "Converting a video" in reactions/README.md).`);
      } else if (!existsSync(clipPath)) {
        errors.push(`${where}: "${r.clip}" not found in the reactions folder.`);
      }
    }

    const num = (key, min, max, fallback) => {
      if (r[key] === undefined) return fallback;
      if (typeof r[key] !== 'number' || Number.isNaN(r[key])) { errors.push(`${where}: "${key}" must be a number.`); return fallback; }
      if (r[key] < min || r[key] > max) { errors.push(`${where}: "${key}" must be between ${min} and ${max}.`); return fallback; }
      return r[key];
    };
    const seconds = num('seconds', 0.5, 10, null);
    if (seconds !== null && seconds > 5) warnings.push(`${where}: ${seconds} seconds is long for a reaction; 2-3 seconds feels best.`);
    const holdSeconds = num('holdSeconds', 0.2, 3, 0.5);
    const size = num('size', 0.05, 1, 0);
    const placement = r.placement ?? 'full';
    if (!PLACEMENTS.includes(placement)) errors.push(`${where}: "placement" must be one of: ${PLACEMENTS.join(', ')}.`);
    const layer = r.layer ?? 'front';
    if (!LAYERS.includes(layer)) errors.push(`${where}: "layer" must be "front" or "behind".`);

    if (errors.length > before || !gesture) return;

    if (gesture.rule.touching?.includes('thumb') && gesture.rule.touching.includes('middle')) {
      warnings.push(`${where}: thumb + middle finger touching is how a snap starts; with "Finger snap to vanish" on, this may also vanish you.`);
    }
    for (const other of out) {
      if (sameRule(other.rule, gesture.rule)) errors.push(`${where}: uses the same gesture as "${other.name}". Each reaction needs its own gesture.`);
    }
    out.push({
      id, name: r.name.trim(), gestureLabel: gesture.label, rule: gesture.rule,
      holdMs: Math.round(holdSeconds * 1000),
      clip: `reactions/${id}${extname(clipPath).toLowerCase()}`, mime,
      seconds, placement, layer, size,
      _source: clipPath,
    });
  });

  for (const r of out) {
    const { size } = await stat(r._source);
    if (size > MAX_BYTES) errors.push(`${r.name}: "${basename(r._source)}" is ${(size / 1048576).toFixed(1)} MB; the limit is 20 MB. Make it shorter or smaller.`);
    else if (size > WARN_BYTES) warnings.push(`${r.name}: "${basename(r._source)}" is ${(size / 1048576).toFixed(1)} MB; under 5 MB keeps calls smooth.`);
  }

  if (outDir && !errors.length) {
    await mkdir(outDir, { recursive: true });
    for (const r of out) await copyFile(r._source, join(outDir, basename(r.clip)));
    const clean = out.map(({ _source, ...r }) => r);
    await writeFile(join(outDir, 'reactions.json'), JSON.stringify({ reactions: clean }, null, 2));
  }
  return { file, reactions: out, errors, warnings };
}

/** Prints the result. Returns false if there were errors. */
export function report({ file, reactions, errors, warnings }) {
  for (const w of warnings) console.warn(`[reactions] warning: ${w}`);
  for (const e of errors) console.error(`[reactions] error: ${e}`);
  if (errors.length) {
    console.error(`[reactions] ${errors.length} problem(s) in ${file}. Fix them and build again (reactions/README.md explains every field).`);
    return false;
  }
  console.log(`[reactions] ${reactions.length} reaction(s) from ${file}: ${reactions.map((r) => `${r.name} (${r.gestureLabel})`).join(', ') || 'none'}`);
  return true;
}

// `node scripts/reactions.mjs`: check only.
if (process.argv[1] && resolve(process.argv[1]) === resolve('scripts/reactions.mjs')) {
  const ok = report(await bundleReactions());
  process.exit(ok ? 0 : 1);
}
