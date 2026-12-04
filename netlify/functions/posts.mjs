import handler from '../../api/posts.js';
import { toNetlify } from '../../lib/netlify-adapter.js';

export default toNetlify(handler);
export const config = { path: '/api/posts' };
