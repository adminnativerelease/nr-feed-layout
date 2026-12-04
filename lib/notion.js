import { HttpError, sendError } from './errors.js';

export { HttpError, sendError };

const API = 'https://api.notion.com/v1';
const VERSION = '2025-09-03';
const KEYS_HELP = 'In Netlify go to Manage > Keys and secrets, then trigger a new deploy.';

async function raw(cfg, path, { method = 'GET', body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Notion-Version': VERSION,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

export async function notion(cfg, path, opts) {
  if (!cfg.token) {
    throw new HttpError(500, `The NOTION_TOKEN key is missing. ${KEYS_HELP}`);
  }
  const { res, data } = await raw(cfg, path, opts);
  if (!res.ok) {
    let msg = data.message || `Notion returned ${res.status}`;
    if (res.status === 401) msg = `Notion rejected the NOTION_TOKEN key. Check it was pasted in full. ${KEYS_HELP}`;
    if (res.status === 404) msg += ' (Connect the integration to the page that holds the database: open it in Notion > ••• > Connections.)';
    throw new HttpError(res.status === 429 ? 429 : 502, msg);
  }
  return data;
}

// ---------- database + schema (cached per warm function) ----------

function extractId(value) {
  // Ignore the ?v=<view id> part of a database link
  const s = String(value || '').split('?')[0].split('#')[0];
  const dashed = s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (dashed) return dashed[0];
  const plainIds = s.match(/[0-9a-f]{32}/gi);
  if (plainIds) return plainIds[plainIds.length - 1].replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
  return '';
}

const caches = new Map();

export async function getSource(cfg) {
  const cacheKey = `${cfg.slug}|${cfg.database}`;
  const hit = caches.get(cacheKey);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit;
  if (!cfg.token) throw new HttpError(500, `The NOTION_TOKEN key is missing. ${KEYS_HELP}`);
  const id = extractId(cfg.database);
  if (!id) throw new HttpError(500, 'No Notion database is set in lib/client-settings.js.');

  // Accept either a data source ID or a database ID / link
  let { res, data } = await raw(cfg, `/data_sources/${id}`);
  if (!res.ok) {
    const db = await raw(cfg, `/databases/${id}`);
    if (db.res.ok && Array.isArray(db.data.data_sources) && db.data.data_sources.length) {
      ({ res, data } = await raw(cfg, `/data_sources/${db.data.data_sources[0].id}`));
    }
  }
  if (!res.ok) {
    if (res.status === 401) throw new HttpError(502, `Notion rejected the NOTION_TOKEN key. ${KEYS_HELP}`);
    throw new HttpError(502, 'The widget cannot see the Notion database. Open the page that holds it in Notion > ••• > Connections and add the integration.');
  }
  const src = { at: Date.now(), id: data.id, schema: data.properties || {}, names: resolveNames(data.properties || {}, cfg.props) };
  caches.set(cacheKey, src);
  return src;
}

function findProp(schema, configured, types, hints, required) {
  if (configured && schema[configured] && types.includes(schema[configured].type)) return configured;
  const entries = Object.entries(schema).filter(([, v]) => types.includes(v.type));
  // Hints are tried in priority order, strongest first
  for (const hint of [].concat(hints || [])) {
    const match = entries.find(([k]) => hint.test(k));
    if (match) return match[0];
  }
  return required && entries.length ? entries[0][0] : '';
}

function resolveNames(schema, P) {
  return {
    title: findProp(schema, P.title, ['title'], null, true),
    image: findProp(schema, P.image, ['files'], [/image|photo|pic|visual|graphic|cover|thumbnail|creative/i, /media|post|content|asset/i, /file/i], true),
    date: findProp(schema, P.date, ['date'], [/post|publish|schedul|go.?live|launch/i, /due|date/i], true),
    status: findProp(schema, P.status, ['status', 'select'], /status|stage|approval/i, false) ||
      findProp(schema, P.status, ['status'], null, true),
    caption: findProp(schema, P.caption, ['rich_text'], /caption|copy|text|body/i, false),
    notes: findProp(schema, P.notes, ['rich_text'], /note|feedback|comment|revision/i, false),
    style: findProp(schema, P.style, ['select'], /style|format|type|kind/i, false),
    pillar: findProp(schema, P.pillar, ['select', 'multi_select'], /pillar|theme|category|topic/i, false),
    tags: findProp(schema, P.tags, ['multi_select'], /tag|platform|channel/i, false),
  };
}

// ---------- page -> post ----------

const plain = (rich) => (Array.isArray(rich) ? rich.map((t) => t.plain_text || '').join('') : '');
const VIDEO_RE = /\.(mp4|mov|m4v|webm)(\?|$)/i;

function fileList(prop) {
  if (!prop || prop.type !== 'files') return [];
  return prop.files
    .map((f) => {
      const url = f.type === 'external' ? f.external && f.external.url : f.file && f.file.url;
      if (!url) return null;
      let path = '';
      try { path = new URL(url, 'https://x').pathname; } catch {}
      const isVideo = VIDEO_RE.test(f.name || '') || VIDEO_RE.test(path);
      return { url, type: isVideo ? 'video' : 'image' };
    })
    .filter(Boolean);
}

function optionOf(prop) {
  if (!prop) return null;
  if (prop.type === 'status') return prop.status;
  if (prop.type === 'select') return prop.select;
  if (prop.type === 'multi_select') return prop.multi_select[0] || null;
  return null;
}

function textOf(prop) {
  if (!prop) return '';
  if (prop.type === 'title') return plain(prop.title);
  if (prop.type === 'rich_text') return plain(prop.rich_text);
  return '';
}

export function toPost(page, names, cfg) {
  const p = page.properties || {};
  let media = fileList(p[names.image]);
  if (!media.length && page.cover) {
    const url = page.cover.type === 'external' ? page.cover.external.url : page.cover.file && page.cover.file.url;
    if (url) media = [{ url, type: 'image' }];
  }
  const status = optionOf(p[names.status]);
  const style = optionOf(p[names.style]);
  const pillar = optionOf(p[names.pillar]);
  const tagsProp = p[names.tags];
  const dateProp = p[names.date];
  return {
    id: page.id,
    url: page.url,
    title: textOf(p[names.title]),
    caption: textOf(p[names.caption]),
    date: dateProp && dateProp.type === 'date' && dateProp.date ? dateProp.date.start : null,
    status: status ? status.name : '',
    statusColor: status ? status.color || 'default' : 'default',
    pillar: pillar ? pillar.name : '',
    style: style ? style.name : '',
    tags: tagsProp && tagsProp.type === 'multi_select' ? tagsProp.multi_select.map((t) => t.name) : [],
    media,
    isReel: media.some((m) => m.type === 'video') || (style && cfg.reelStyles.includes(style.name)) || false,
  };
}

export async function queryAllPages(cfg, src) {
  const pages = [];
  let cursor;
  do {
    const body = { page_size: 100, start_cursor: cursor };
    if (src.names.date) body.sorts = [{ property: src.names.date, direction: 'descending' }];
    const data = await notion(cfg, `/data_sources/${src.id}/query`, { method: 'POST', body });
    pages.push(...data.results.filter((r) => r.object === 'page' && !r.in_trash && !r.archived));
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor && pages.length < 1000);
  return pages;
}

export function statusOptions(src) {
  const prop = src.schema[src.names.status];
  if (!prop) return [];
  const opts = prop.type === 'status' ? prop.status.options : prop.type === 'select' ? prop.select.options : [];
  return opts.map((o) => ({ name: o.name, color: o.color }));
}

export function statusValue(type, name) {
  return type === 'select' ? { select: { name } } : { status: { name } };
}

// Newest post date first; posts with no date go last
export function byDateDesc(a, b) {
  if (!a.date && !b.date) return 0;
  if (!a.date) return 1;
  if (!b.date) return -1;
  return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
}
