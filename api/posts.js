import { clientFor, listClients, mode } from '../lib/config.js';
import { byDateDesc, getSource, queryAllPages, sendError, statusOptions, toPost } from '../lib/notion.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { cfg, isMaster } = clientFor(req);

    // Master password with no client picked: return the client list for the chooser
    if (!cfg) return res.status(200).json({ mode, clients: listClients() });

    const src = await getSource(cfg);
    const pages = await queryAllPages(cfg, src);
    let posts = pages.map((p) => toPost(p, src.names, cfg));

    if (cfg.hiddenStatuses.length) posts = posts.filter((p) => !cfg.hiddenStatuses.includes(p.status));
    if (cfg.onlyTags.length) posts = posts.filter((p) => p.tags.some((t) => cfg.onlyTags.includes(t)));
    posts.sort(byDateDesc);

    res.status(200).json({
      mode,
      client: cfg.slug,
      showClientSwitch: mode === 'multi' && isMaster,
      profile: cfg.profile,
      statuses: statusOptions(src).filter((s) => !cfg.hiddenStatuses.includes(s.name)),
      approvedStatus: cfg.statusApproved,
      canApprove: Boolean(src.names.status),
      canRequestChanges: Boolean(src.names.status || src.names.notes),
      canReorder: Boolean(src.names.date),
      posts,
      fetchedAt: new Date().toISOString(),
    });
  } catch (err) {
    sendError(res, err);
  }
}
