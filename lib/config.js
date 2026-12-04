// Reads the settings file and works out which client a request is for.
// Netlify keys you need: NOTION_TOKEN, plus ACCESS_KEY (single mode) or an
// optional ACCESS_KEY master password (multi-client mode).
import settings from './client-settings.js';
import { HttpError } from './errors.js';

const env = (name, fallback) => {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
};

const list = (value, fallback) => {
  if (value === undefined || value === '') return fallback;
  return String(value).split(',').map((s) => s.trim()).filter(Boolean);
};

const PROP_KEYS = ['title', 'image', 'date', 'status', 'caption', 'notes', 'style', 'pillar', 'tags'];
const DEFAULT_REELS = ['Reel', 'Edited Reel', 'B-Roll', 'Face to Cam', 'Trending', 'Video'];

const isMulti = Array.isArray(settings.clients);
export const mode = isMulti ? 'multi' : 'single';

// The master password. In single mode it is the only password.
export const masterKey = env('ACCESS_KEY', '');

function build(c, { allowEnvOverrides }) {
  const P = c.props || {};
  const o = (name, fallback) => (allowEnvOverrides ? env(name, fallback) : fallback);
  const slugEnv = String(c.slug || '').toUpperCase().replace(/[^A-Z0-9]/g, '_');
  return {
    slug: c.slug || '',
    accessKey: c.accessKey || '',
    // A client can use its own Notion connection with a NOTION_TOKEN_<SLUG> key
    token: env(slugEnv ? `NOTION_TOKEN_${slugEnv}` : '', '') || env('NOTION_TOKEN', ''),
    database: o('NOTION_DATABASE', c.database),
    props: Object.fromEntries(PROP_KEYS.map((k) => [k, o(`PROP_${k.toUpperCase()}`, P[k] || '')])),
    statusApproved: o('STATUS_APPROVED', c.statusApproved || 'Approved'),
    statusChanges: o('STATUS_CHANGES', c.statusChanges || 'In progress'),
    hiddenStatuses: allowEnvOverrides ? list(process.env.HIDE_STATUSES, c.hiddenStatuses || []) : c.hiddenStatuses || [],
    onlyTags: allowEnvOverrides ? list(process.env.ONLY_TAGS, c.onlyTags || []) : c.onlyTags || [],
    reelStyles: allowEnvOverrides
      ? list(process.env.REEL_STYLES, c.reelStyles || DEFAULT_REELS)
      : c.reelStyles || DEFAULT_REELS,
    profile: {
      handle: o('IG_HANDLE', (c.profile && c.profile.handle) || ''),
      name: o('IG_NAME', (c.profile && c.profile.name) || ''),
      bio: o('IG_BIO', (c.profile && c.profile.bio) || ''),
      avatar: o('IG_AVATAR_URL', (c.profile && c.profile.avatar) || ''),
    },
  };
}

const clients = isMulti
  ? settings.clients.map((c) => build(c, { allowEnvOverrides: false }))
  : [build(settings, { allowEnvOverrides: true })];

export function listClients() {
  return clients.map((c) => ({ slug: c.slug, name: c.profile.name, handle: c.profile.handle }));
}

// Finds the client for this request and checks its password.
export function clientFor(req) {
  const q = req.query || {};
  const key = q.key || req.headers['x-widget-key'] || '';
  const isMaster = Boolean(masterKey) && key === masterKey;

  if (!isMulti) {
    if (masterKey && !isMaster) throw new HttpError(401, 'This widget link is missing its key (?key=...).');
    return { cfg: clients[0], isMaster };
  }

  const slug = String(q.client || '').toLowerCase();
  if (!slug) {
    if (isMaster) return { cfg: null, isMaster };
    throw new HttpError(400, 'This link needs a client, like ?client=name&key=password.');
  }
  const cfg = clients.find((c) => c.slug === slug);
  // Same message for unknown client and wrong key, so links can't be guessed
  if (!cfg || !(isMaster || (cfg.accessKey && key === cfg.accessKey))) {
    throw new HttpError(401, 'This link is not valid. Check the client name and key.');
  }
  return { cfg, isMaster };
}
