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
const PLACEMENTS = ['full', 'center', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'near-hand', 'fingertip'];
const LAYERS = ['front', 'behind'];
const MIME = { '.gif': 'image/gif', '.webp': 'image/webp', '.png': 'image/png', '.apng': 'image/png' };
const KNOWN_FIELDS = ['name', 'gesture', 'clip', 'text', 'color', 'seconds', 'placement', 'layer', 'size', 'holdSeconds', 'then', 'also'];
const THEN_FIELDS = ['gesture', 'clip', 'text', 'color', 'seconds', 'placement', 'layer', 'size', 'holdSeconds', 'within'];
const ALSO_FIELDS = ['clip', 'text', 'color', 'placement', 'layer', 'size'];
const MAX_TEXT = 40;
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
    return { rule: { fingers, ...(p.thumbPoints && { thumbPoints: p.thumbPoints }), ...(p.touching && { touching: p.touching }), ...(p.together && { together: true }), ...(p.motion && { motion: p.motion }), ...(p.oneHand && { oneHand: true }) }, label: p.label };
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
 * What tells two rules apart: fingers one wants up and the other down, and opposite thumb
 * directions. With only one such difference, a single misread finger swaps the reactions.
 * Opposite thumb directions count twice: turning the whole hand over is hard to misread.
 */
function differences(a, b) {
  if (a.motion || b.motion) return ['motion', 'motion']; // a moving gesture can't be mistaken for a still one
  const out = FINGERS.filter((f) => ['up', 'down'].includes(a.fingers[f]) && ['up', 'down'].includes(b.fingers[f]) && a.fingers[f] !== b.fingers[f])
    .map((f) => `${f} ${a.fingers[f]} vs ${b.fingers[f]}`);
  if (a.thumbPoints && b.thumbPoints && a.thumbPoints !== b.thumbPoints) out.push('thumb direction', 'thumb direction');
  return out;
}

/** Warns about fields that aren't in `known` (they are ignored), with a "did you mean" hint. */
function unknownFields(obj, known, where, warnings) {
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.startsWith('_')) continue; // comments
    if (!known.includes(key)) {
      const hint = closest(key, known);
      warnings.push(`${where}: unknown field "${key}" is ignored${hint ? ` (did you mean "${hint}"?)` : ''}.`);
    }
  }
}

/** Checks "clip": an animation file inside the reactions folder. */
function readClip(r, where, errors) {
  if (typeof r.clip !== 'string' || !r.clip.trim()) {
    errors.push(`${where}: "clip" is required: the file name of your GIF / WebP / APNG inside the reactions folder `
      + '(or use "text" for a text sticker).');
    return { clipPath: null, mime: null };
  }
  const clipPath = resolve(SRC, r.clip);
  const mime = MIME[extname(clipPath).toLowerCase()];
  if (relative(resolve(SRC), clipPath).startsWith('..')) {
    errors.push(`${where}: "clip" must be inside the reactions folder.`);
  } else if (!mime) {
    errors.push(`${where}: "${r.clip}" is not a supported animation. Use .gif, .webp or .png/.apng `
      + `(for an MP4 or other video, see "Converting a video" in reactions/README.md).`);
  } else if (!existsSync(clipPath)) {
    errors.push(`${where}: "${r.clip}" not found in the reactions folder.`);
  }
  return { clipPath, mime };
}

const MAX_ALSO = 3;

/**
 * Reads "also": more animations (or texts) shown at the same time as the first, e.g. lights behind
 * you and a dancing dog in each bottom corner. One object, or a list of up to MAX_ALSO. They have no
 * gesture or timing of their own. Returns the list, or null if there were problems.
 */
function readAlsoList(a, where, errors, warnings) {
  const list = Array.isArray(a) ? a : [a];
  if (!list.length || list.length > MAX_ALSO) {
    errors.push(`${where}: "also" takes 1 to ${MAX_ALSO} animations; this has ${list.length}.`);
    return null;
  }
  const read = list.map((x, i) => readAlso(x, list.length > 1 ? `${where} ${i + 1}` : where, errors, warnings));
  return read.every(Boolean) ? read : null;
}

function readAlso(a, where, errors, warnings) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) {
    errors.push(`${where}: "also" must be an object like { "clip": "dog.webp", "placement": "bottom-right" }, or a list of them.`);
    return null;
  }
  const before = errors.length;
  unknownFields(a, ALSO_FIELDS, where, warnings);
  let clipPath = null, mime = null, text = null, color = null;
  if (a.clip !== undefined && a.text !== undefined) errors.push(`${where}: use only one of "clip" and "text".`);
  else if (a.text !== undefined) {
    if (typeof a.text !== 'string' || !a.text.trim()) errors.push(`${where}: "text" must be some words, e.g. "BRB".`);
    else if (a.text.trim().length > MAX_TEXT) errors.push(`${where}: "text" is ${a.text.trim().length} characters; keep it to ${MAX_TEXT} so it stays readable.`);
    else text = a.text.trim();
  } else ({ clipPath, mime } = readClip(a, where, errors));
  if (a.color !== undefined) {
    if (typeof a.color !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(a.color)) errors.push(`${where}: "color" must be a colour like "#ff3b6b".`);
    else if (!text) warnings.push(`${where}: "color" is only used with "text", so it is ignored here.`);
    else { const c = a.color.toLowerCase(); color = c.length === 4 ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : c; }
  }
  let size = 0;
  if (a.size !== undefined) {
    if (typeof a.size !== 'number' || a.size < 0.05 || a.size > 1) errors.push(`${where}: "size" must be a number between 0.05 and 1.`);
    else size = a.size;
  }
  const placement = a.placement ?? (text ? 'center' : 'full');
  if (!PLACEMENTS.includes(placement)) errors.push(`${where}: "placement" must be one of: ${PLACEMENTS.join(', ')}.`);
  const layer = a.layer ?? 'front';
  if (!LAYERS.includes(layer)) errors.push(`${where}: "layer" must be "front" or "behind".`);
  return errors.length > before ? null : { clipPath, mime, text, color, size, placement, layer };
}

/**
 * Reads the parts a reaction and a combo's follow-up have in common: gesture, animation, timing and
 * placement. Problems go to `errors`; returns null if there were any.
 */
function readStep(r, where, presets, errors, warnings, { followUp = false } = {}) {
  const before = errors.length;
  const gesture = readGesture(r.gesture, presets, where, errors);

  // What it shows: an animation file (relative to reactions/) or a text sticker.
  let clipPath = null;
  let mime = null;
  let text = null;
  if (r.clip !== undefined && r.text !== undefined) {
    errors.push(`${where}: use only one of "clip" and "text".`);
  } else if (r.text !== undefined) {
    if (typeof r.text !== 'string' || !r.text.trim()) errors.push(`${where}: "text" must be some words, e.g. "BRB".`);
    else if (r.text.trim().length > MAX_TEXT) errors.push(`${where}: "text" is ${r.text.trim().length} characters; keep it to ${MAX_TEXT} so it stays readable.`);
    else text = r.text.trim();
  } else {
    ({ clipPath, mime } = readClip(r, where, errors));
  }

  let color = null;
  if (r.color !== undefined) {
    if (typeof r.color !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(r.color)) {
      errors.push(`${where}: "color" must be a colour like "#ff3b6b" (or short, like "#f36").`);
    } else if (!text) {
      warnings.push(`${where}: "color" is only used with "text", so it is ignored here.`);
    } else {
      const c = r.color.toLowerCase();
      color = c.length === 4 ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : c;
    }
  }

  const num = (key, min, max, fallback) => {
    if (r[key] === undefined) return fallback;
    if (typeof r[key] !== 'number' || Number.isNaN(r[key])) { errors.push(`${where}: "${key}" must be a number.`); return fallback; }
    if (r[key] < min || r[key] > max) { errors.push(`${where}: "${key}" must be between ${min} and ${max}.`); return fallback; }
    return r[key];
  };
  let seconds = null;
  if (r.seconds === 'hold') seconds = 'hold';
  else if (typeof r.seconds === 'string') errors.push(`${where}: "seconds" must be a number (0.5 to 10) or "hold".`);
  else seconds = num('seconds', 0.5, 10, null);
  if (typeof seconds === 'number' && seconds > 5) warnings.push(`${where}: ${seconds} seconds is long for a reaction; 2-3 seconds feels best.`);
  // A follow-up is a quick move (closing your hand), so it only needs a short hold.
  const holdSeconds = followUp ? num('holdSeconds', 0.1, 3, 0.15) : num('holdSeconds', 0.2, 3, 0.5);
  const within = followUp ? num('within', 0.5, 10, 2) : null;
  const size = num('size', 0.05, 1, 0);
  const placement = r.placement ?? (text ? 'center' : 'full');
  if (!PLACEMENTS.includes(placement)) errors.push(`${where}: "placement" must be one of: ${PLACEMENTS.join(', ')}.`);
  const layer = r.layer ?? 'front';
  if (!LAYERS.includes(layer)) errors.push(`${where}: "layer" must be "front" or "behind".`);

  if (gesture?.rule.motion && followUp) {
    errors.push(`${where}: "${r.gesture}" is a moving gesture; a combo's second step must be a held gesture.`);
  }
  if (gesture?.rule.motion && seconds === 'hold') {
    errors.push(`${where}: "seconds": "hold" needs a held gesture; "${r.gesture}" is a moving one. Use a number of seconds.`);
  }
  if (errors.length > before || !gesture) return null;
  if (gesture.rule.touching?.includes('thumb') && gesture.rule.touching.includes('middle')) {
    warnings.push(`${where}: thumb + middle finger touching is how a snap starts; while "Finger snap to vanish" is on, this gesture is ignored.`);
  }
  return { gesture, clipPath, mime, text, color, seconds, holdSeconds, within, size, placement, layer };
}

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

    unknownFields(r, KNOWN_FIELDS, where, warnings);

    if (typeof r.name !== 'string' || !r.name.trim()) errors.push(`${where}: "name" is required.`);
    const id = typeof r.name === 'string' ? slug(r.name) : '';
    if (id && ids.has(id)) errors.push(`${where}: another reaction is already named "${ids.get(id)}". Names must be different.`);
    else if (id) ids.set(id, r.name);

    const step = readStep(r, where, presets, errors, warnings);

    // A combo: a second gesture, made while the first animation plays (or just after), plays another.
    let then = null;
    if (r.then !== undefined) {
      const thenWhere = `${where} > then`;
      if (!r.then || typeof r.then !== 'object' || Array.isArray(r.then)) {
        errors.push(`${thenWhere}: "then" must be an object like { "gesture": "fist", "clip": "boom.webp" }.`);
      } else if (r.then.then !== undefined) {
        errors.push(`${thenWhere}: a combo has two steps; the second step can't have its own "then".`);
      } else {
        unknownFields(r.then, THEN_FIELDS, thenWhere, warnings);
        then = readStep(r.then, thenWhere, presets, errors, warnings, { followUp: true });
        if (then && step && sameRule(then.gesture.rule, step.gesture.rule)) {
          errors.push(`${thenWhere}: uses the same gesture as the first step. Use a different one (e.g. open palm, then fist).`);
        }
      }
    }

    let also = [];
    if (r.also !== undefined) {
      also = readAlsoList(r.also, `${where} > also`, errors, warnings) ?? [];
    }

    if (errors.length > before || !step) return;

    const lookAlikes = [];
    const same = [];
    for (const other of out) {
      if (sameRule(other.rule, step.gesture.rule)) { same.push(`"${other.name}"`); continue; }
      const diff = differences(step.gesture.rule, other.rule);
      if (diff.length === 1) lookAlikes.push(`"${other.name}" (${diff[0]})`);
    }
    if (same.length) {
      warnings.push(`${where}: uses the same gesture as ${same.join(', ')}, so only one of them can be on at a time `
        + '(switching one on in the popup switches the other off).');
    }
    if (lookAlikes.length) {
      warnings.push(`${where}: only one finger away from ${lookAlikes.join(', ')}. If the camera misreads that finger, `
        + 'the other reaction plays, so these are best not switched on together.');
    }
    const name = r.name.trim();
    const shape = (s, stepId, stepName) => ({
      id: stepId, name: stepName, gestureLabel: s.gesture.label, rule: s.gesture.rule,
      holdMs: Math.round(s.holdSeconds * 1000),
      clip: s.clipPath ? `reactions/${stepId}${extname(s.clipPath).toLowerCase()}` : '', mime: s.mime ?? '',
      ...(s.text && { text: s.text }), ...(s.color && { color: s.color }),
      seconds: s.seconds, placement: s.placement, layer: s.layer, size: s.size,
      _source: s.clipPath,
    });
    out.push({
      ...shape(step, id, name),
      then: then ? { ...shape(then, `${id}--then`, `${name} (then)`), withinMs: Math.round(then.within * 1000) } : null,
      also: also.map((a, i) => {
        const alsoId = `${id}--also${i ? `-${i + 1}` : ''}`; // rock-on--also, rock-on--also-2, ...
        return {
          id: alsoId, name: `${name} (also${i ? ` ${i + 1}` : ''})`,
          clip: a.clipPath ? `reactions/${alsoId}${extname(a.clipPath).toLowerCase()}` : '', mime: a.mime ?? '',
          ...(a.text && { text: a.text }), ...(a.color && { color: a.color }),
          placement: a.placement, layer: a.layer, size: a.size, _source: a.clipPath,
        };
      }),
    });
  });

  const steps = out.flatMap((r) => [r, r.then, ...r.also].filter(Boolean)).filter((r) => r._source); // the ones with a file
  for (const r of steps) {
    const { size } = await stat(r._source);
    if (size > MAX_BYTES) errors.push(`${r.name}: "${basename(r._source)}" is ${(size / 1048576).toFixed(1)} MB; the limit is 20 MB. Make it shorter or smaller.`);
    else if (size > WARN_BYTES) warnings.push(`${r.name}: "${basename(r._source)}" is ${(size / 1048576).toFixed(1)} MB; under 5 MB keeps calls smooth.`);
  }

  if (outDir && !errors.length) {
    await mkdir(outDir, { recursive: true });
    for (const r of steps) await copyFile(r._source, join(outDir, basename(r.clip)));
    const strip = ({ _source, ...r }) => r;
    const clean = out.map((r) => ({ ...strip(r), then: r.then ? strip(r.then) : null, also: r.also.map(strip) }));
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
  const kind = (r) => (r.text ? `, text "${r.text}"` : '');
  const label = (r) => `${r.name} (${r.gestureLabel}${kind(r)}${r.seconds === 'hold' ? ', held' : ''}${r.then ? `, then ${r.then.gestureLabel}` : ''})`;
  console.log(`[reactions] ${reactions.length} reaction(s) from ${file}: ${reactions.map(label).join(', ') || 'none'}`);
  return true;
}

// `node scripts/reactions.mjs`: check only.
if (process.argv[1] && resolve(process.argv[1]) === resolve('scripts/reactions.mjs')) {
  const ok = report(await bundleReactions());
  process.exit(ok ? 0 : 1);
}
