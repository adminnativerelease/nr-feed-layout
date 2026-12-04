import { clientFor } from '../lib/config.js';
import { HttpError, getSource, notion, sendError, statusValue, toPost } from '../lib/notion.js';

const ID_RE = /^[0-9a-f-]{32,36}$/i;
const norm = (id) => String(id || '').replace(/-/g, '').toLowerCase();

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try {
    return JSON.parse(req.body || '{}');
  } catch {
    return {};
  }
}

async function getPage(cfg, id, src) {
  if (!ID_RE.test(String(id || ''))) throw new HttpError(400, 'Invalid post id');
  const page = await notion(cfg, `/pages/${id}`);
  // Only touch pages that live in the widget's database
  const parent = page.parent || {};
  if (parent.data_source_id && norm(parent.data_source_id) !== norm(src.id)) {
    throw new HttpError(403, 'That post is not in the widget database');
  }
  return page;
}

function chunk(text, size = 1900) {
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Use POST');
    const { cfg } = clientFor(req);
    if (!cfg) throw new HttpError(400, 'Pick a client first.');
    const src = await getSource(cfg);
    const N = src.names;
    const { action, id, otherId, feedback } = readBody(req);

    if (action === 'approve') {
      if (!N.status) throw new HttpError(400, 'This database has no Status property to update.');
      const page = await getPage(cfg, id, src);
      const type = src.schema[N.status].type;
      const updated = await notion(cfg, `/pages/${page.id}`, {
        method: 'PATCH',
        body: { properties: { [N.status]: statusValue(type, cfg.statusApproved) } },
      });
      return res.status(200).json({ post: toPost(updated, N, cfg) });
    }

    if (action === 'request_changes') {
      const text = String(feedback || '').trim().slice(0, 5000);
      if (!text) throw new HttpError(400, 'Please write what should change');
      const page = await getPage(cfg, id, src);
      const properties = {};
      if (N.status) properties[N.status] = statusValue(src.schema[N.status].type, cfg.statusChanges);
      const notesProp = N.notes && page.properties[N.notes];
      if (notesProp && notesProp.type === 'rich_text') {
        const existing = notesProp.rich_text.map((t) => ({
          type: 'text',
          text: { content: t.plain_text, link: t.href ? { url: t.href } : null },
          annotations: t.annotations,
        }));
        const stamp = new Date().toISOString().slice(0, 10);
        const add = `${existing.length ? '\n\n' : ''}Feedback (${stamp}): ${text}`;
        const pieces = chunk(add).map((c) => ({ type: 'text', text: { content: c } }));
        properties[N.notes] = { rich_text: [...existing, ...pieces].slice(-100) };
      } else {
        // No Notes property: leave the feedback as a comment on the post instead
        await notion(cfg, '/comments', {
          method: 'POST',
          body: { parent: { page_id: page.id }, rich_text: [{ type: 'text', text: { content: `Feedback: ${text}`.slice(0, 1900) } }] },
        });
      }
      const updated = Object.keys(properties).length
        ? await notion(cfg, `/pages/${page.id}`, { method: 'PATCH', body: { properties } })
        : page;
      return res.status(200).json({ post: toPost(updated, N, cfg) });
    }

    if (action === 'swap') {
      if (!N.date) throw new HttpError(400, 'This database has no date property to reorder by.');
      if (id === otherId) throw new HttpError(400, 'Pick two different posts');
      const [a, b] = await Promise.all([getPage(cfg, id, src), getPage(cfg, otherId, src)]);
      const dateOf = (p) => {
        const d = p.properties[N.date] && p.properties[N.date].date;
        return d ? { start: d.start, end: d.end || null, time_zone: d.time_zone || null } : null;
      };
      const da = dateOf(a);
      const db = dateOf(b);
      const [ua, ub] = await Promise.all([
        notion(cfg, `/pages/${a.id}`, { method: 'PATCH', body: { properties: { [N.date]: { date: db } } } }),
        notion(cfg, `/pages/${b.id}`, { method: 'PATCH', body: { properties: { [N.date]: { date: da } } } }),
      ]);
      return res.status(200).json({ posts: [toPost(ua, N, cfg), toPost(ub, N, cfg)] });
    }

    throw new HttpError(400, 'Unknown action');
  } catch (err) {
    sendError(res, err);
  }
}
