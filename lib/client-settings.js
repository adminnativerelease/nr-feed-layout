// CLIENT SETTINGS
// Filled in by scripts/configure.mjs. Two shapes are supported:
//
// One account:   export default { database, profile, props, ... }
// Many clients:  export default { clients: [ { slug, accessKey, database, profile, props, ... }, ... ] }
//
// Leave a property name blank ('') to let the widget find it automatically.

export default {
  database: '',
  profile: { handle: '', name: '', bio: '', avatar: '' },
  props: { title: '', image: '', date: '', status: '', caption: '', notes: '', style: '', pillar: '', tags: '' },
  statusApproved: 'Approved',
  statusChanges: 'In progress',
  hiddenStatuses: [],
  onlyTags: [],
};
