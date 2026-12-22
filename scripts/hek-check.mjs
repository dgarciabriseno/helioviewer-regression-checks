#!/usr/bin/env node
// Daily data check: fetches the coronal hole (CH) events for one day from the Heliophysics Event
// Knowledgebase (HEK) and compares them with a committed baseline.
//
//   node scripts/hek-check.mjs            # check: exit 0 unchanged, 1 changed, 2 fetch/parse error
//   node scripts/hek-check.mjs --update   # (re)write the baseline file
//   node scripts/hek-check.mjs --print-url  # print the HEK query URL and exit
//
// On a change, writes hek-report.md (human-readable summary) and hek-current.json (the normalized
// fetch). On an error, writes hek-report.md describing it.
//
// Env overrides (for testing): HEK_URL (full query URL), HEK_DATA_FILE (baseline path).
// No dependencies: Node 22 built-in fetch.

import { readFile, writeFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATE = '2018-04-07';
const EVENT_TYPE = 'ch';
const ENDPOINT = 'https://www.lmsal.com/hek/her';
const PARAMS = {
  cosec: '2', // JSON output
  cmd: 'search',
  type: 'column',
  event_type: EVENT_TYPE,
  event_starttime: `${DATE}T00:00:00`,
  event_endtime: `${DATE}T23:59:59`,
  event_coordsys: 'helioprojective',
  x1: '-1200',
  x2: '1200',
  y1: '-1200',
  y2: '1200',
  result_limit: '500',
  page: '1',
};

const TIMEOUT_MS = 60_000;
const ATTEMPTS = 3;
const RETRY_DELAYS_MS = [5_000, 15_000];

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_FILE = resolve(ROOT, process.env.HEK_DATA_FILE || `data/hek-coronal-holes-${DATE}.json`);
const REPORT_FILE = join(ROOT, 'hek-report.md');
const CURRENT_FILE = join(ROOT, 'hek-current.json');

const MAX_REPORT_CHARS = 50_000; // GitHub issue bodies are capped at 65,536 characters
const MAX_VALUE_CHARS = 120;

const QUERY_URL = process.env.HEK_URL || `${ENDPOINT}?${new URLSearchParams(PARAMS)}`;

// ---------------------------------------------------------------------------------------------
// Fetch & normalize

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOnce(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}: ${text.slice(0, 300)}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`Response is not valid JSON (${e.message}): ${text.slice(0, 300)}`);
  }
}

async function fetchHek(url) {
  let lastError;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      return await fetchOnce(url);
    } catch (e) {
      lastError = e;
      const detail = e.cause ? `${e.message} (${e.cause.message || e.cause})` : e.message;
      console.error(`Attempt ${attempt}/${ATTEMPTS} failed: ${detail}`);
      if (attempt < ATTEMPTS) await sleep(RETRY_DELAYS_MS[attempt - 1]);
    }
  }
  const cause = lastError.cause ? ` (${lastError.cause.message || lastError.cause})` : '';
  throw new Error(`HEK request failed after ${ATTEMPTS} attempts: ${lastError.message}${cause}`);
}

function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((k) => [k, sortKeysDeep(value[k])]),
    );
  }
  return value;
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const assocKey = (a) => [a.first_ivorn, a.second_ivorn, a.edge_type].join(' | ');

function normalize(json, url) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.result) || !Array.isArray(json.association)) {
    throw new Error(
      `Unexpected response shape: expected {result: [], association: []}, got keys ` +
        `[${json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json}]`,
    );
  }
  if (json.overmax !== false) {
    throw new Error(
      `HEK reported overmax=${JSON.stringify(json.overmax)}: results would be truncated ` +
        `(result_limit=${new URL(url).searchParams.get('result_limit')}). Raise the limit or paginate.`,
    );
  }
  const u = new URL(url);
  return sortKeysDeep({
    query: { endpoint: `${u.origin}${u.pathname}`, params: Object.fromEntries(u.searchParams) },
    result: [...json.result].sort((a, b) => cmp(String(a.kb_archivid), String(b.kb_archivid))),
    association: [...json.association].sort((a, b) => cmp(assocKey(a), assocKey(b))),
    overmax: json.overmax,
  });
}

const serialize = (data) => `${JSON.stringify(data, null, 2)}\n`;

// ---------------------------------------------------------------------------------------------
// Report

const fmt = (v) => {
  if (v === undefined) return '_(absent)_';
  if (v === '') return '_(empty)_';
  let s = typeof v === 'string' ? v : JSON.stringify(v);
  if (s.length > MAX_VALUE_CHARS) s = `${s.slice(0, MAX_VALUE_CHARS)}… (${s.length} chars)`;
  return `\`${s.replace(/`/g, "'").replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')}\``;
};

const eventLabel = (e) =>
  `\`${e.kb_archivid}\` (${e.event_starttime ?? '?'} → ${e.event_endtime ?? '?'}, ${e.frm_name ?? '?'})`;

function byKey(list, keyFn) {
  const map = new Map();
  let duplicates = 0;
  for (const item of list) {
    const k = keyFn(item);
    if (map.has(k)) duplicates++;
    map.set(k, item);
  }
  return { map, duplicates };
}

function buildReport(saved, current) {
  const lines = [];
  const push = (...l) => lines.push(...l);

  push(
    `**The HEK coronal hole data for ${DATE} differs from the saved baseline.**`,
    '',
    '| | Saved | Current |',
    '| --- | --- | --- |',
    `| Events | ${saved.result?.length ?? '?'} | ${current.result.length} |`,
    `| Associations | ${saved.association?.length ?? '?'} | ${current.association.length} |`,
    '',
  );

  if (JSON.stringify(saved.query) !== JSON.stringify(current.query)) {
    push('The **query parameters** differ from those recorded in the baseline (was the baseline regenerated?).', '');
  }
  if (saved.overmax !== current.overmax) {
    push(`\`overmax\` changed: ${fmt(saved.overmax)} → ${fmt(current.overmax)}`, '');
  }

  const s = byKey(saved.result ?? [], (e) => String(e.kb_archivid));
  const c = byKey(current.result, (e) => String(e.kb_archivid));
  if (s.duplicates || c.duplicates) {
    push(`⚠️ Duplicate \`kb_archivid\`s found (saved: ${s.duplicates}, current: ${c.duplicates}); the per-event diff below may be incomplete.`, '');
  }

  const added = [...c.map.keys()].filter((k) => !s.map.has(k));
  const removed = [...s.map.keys()].filter((k) => !c.map.has(k));
  const changed = [...c.map.keys()].filter(
    (k) => s.map.has(k) && JSON.stringify(s.map.get(k)) !== JSON.stringify(c.map.get(k)),
  );

  if (added.length) {
    push(`### Added events (${added.length})`, '', ...added.map((k) => `- ${eventLabel(c.map.get(k))}`), '');
  }
  if (removed.length) {
    push(`### Removed events (${removed.length})`, '', ...removed.map((k) => `- ${eventLabel(s.map.get(k))}`), '');
  }
  if (changed.length) {
    push(`### Changed events (${changed.length})`, '');
    for (const k of changed) {
      const a = s.map.get(k);
      const b = c.map.get(k);
      const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])]
        .sort()
        .filter((f) => JSON.stringify(a[f]) !== JSON.stringify(b[f]));
      push(`#### ${eventLabel(b)}`, '', '| Field | Saved | Current |', '| --- | --- | --- |');
      for (const f of fields) push(`| \`${f}\` | ${fmt(a[f])} | ${fmt(b[f])} |`);
      push('');
    }
  }

  const sa = byKey(saved.association ?? [], assocKey);
  const ca = byKey(current.association, assocKey);
  const assocAdded = [...ca.map.keys()].filter((k) => !sa.map.has(k));
  const assocRemoved = [...sa.map.keys()].filter((k) => !ca.map.has(k));
  const assocChanged = [...ca.map.keys()].filter(
    (k) => sa.map.has(k) && JSON.stringify(sa.map.get(k)) !== JSON.stringify(ca.map.get(k)),
  );
  if (assocAdded.length) {
    push(`### Added associations (${assocAdded.length})`, '', ...assocAdded.map((k) => `- \`${k}\``), '');
  }
  if (assocRemoved.length) {
    push(`### Removed associations (${assocRemoved.length})`, '', ...assocRemoved.map((k) => `- \`${k}\``), '');
  }
  if (assocChanged.length) {
    push(`### Changed associations (${assocChanged.length})`, '', ...assocChanged.map((k) => `- \`${k}\``), '');
  }

  if (!added.length && !removed.length && !changed.length && !assocAdded.length && !assocRemoved.length && !assocChanged.length) {
    push('No per-event differences were found; the files differ in structure or ordering. Compare `hek-current.json` from the artifact with the baseline.', '');
  }

  let report = lines.join('\n');
  if (report.length > MAX_REPORT_CHARS) {
    report = `${report.slice(0, report.lastIndexOf('\n', MAX_REPORT_CHARS))}\n\n…\n\n**Report truncated.** See \`hek-current.json\` in the workflow artifact for the full data.\n`;
  }
  return report;
}

// ---------------------------------------------------------------------------------------------
// Main

async function main() {
  if (process.argv.includes('--print-url')) {
    console.log(QUERY_URL);
    return 0;
  }
  const update = process.argv.includes('--update');

  if (!update) {
    // Don't leave stale outputs from a previous local run lying around.
    await rm(REPORT_FILE, { force: true });
    await rm(CURRENT_FILE, { force: true });
  }

  console.log(`Fetching ${QUERY_URL}`);
  let current;
  try {
    current = normalize(await fetchHek(QUERY_URL), QUERY_URL);
  } catch (e) {
    console.error(`::error::${e.message}`);
    if (!update) {
      await writeFile(
        REPORT_FILE,
        [
          `**The check errored** before the HEK data could be compared with the baseline.`,
          '',
          '```',
          e.message,
          '```',
          '',
        ].join('\n'),
      );
    }
    return 2;
  }
  console.log(`Fetched ${current.result.length} events, ${current.association.length} associations.`);

  if (update) {
    let previous = null;
    try {
      previous = await readFile(DATA_FILE, 'utf8');
    } catch {}
    const next = serialize(current);
    if (previous === next) {
      console.log(`Baseline unchanged: ${DATA_FILE}`);
    } else {
      await writeFile(DATA_FILE, next);
      console.log(`Wrote baseline: ${DATA_FILE}`);
    }
    return 0;
  }

  let savedText;
  try {
    savedText = await readFile(DATA_FILE, 'utf8');
  } catch (e) {
    const msg = `Cannot read baseline ${DATA_FILE}: ${e.message}. Run with --update to create it.`;
    console.error(`::error::${msg}`);
    await writeFile(REPORT_FILE, `**The check errored**: ${msg}\n`);
    return 2;
  }
  let saved;
  try {
    saved = JSON.parse(savedText);
  } catch (e) {
    const msg = `Baseline ${DATA_FILE} is not valid JSON: ${e.message}`;
    console.error(`::error::${msg}`);
    await writeFile(REPORT_FILE, `**The check errored**: ${msg}\n`);
    return 2;
  }

  const currentText = serialize(current);
  if (serialize(sortKeysDeep(saved)) === currentText) {
    console.log('HEK data unchanged.');
    return 0;
  }

  await writeFile(CURRENT_FILE, currentText);
  await writeFile(REPORT_FILE, buildReport(saved, current));
  console.error(`::error::HEK data differs from the baseline. See ${REPORT_FILE}.`);
  return 1;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e);
    process.exit(2);
  },
);
