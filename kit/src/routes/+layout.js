import { redirect } from '@sveltejs/kit';
import { legacyWorkspaceHref, resolveTool } from '$lib/workspace.js';

export const ssr = false;

// Existing bookmarks, password-change links and old clients can still use their original URLs.
export function load({ url }) {
  const destination = legacyWorkspaceHref(url);
  let signedIn = false;
  try { signedIn = !!localStorage.getItem('token'); } catch { /* Storage is optional on public pages. */ }
  if (!signedIn && ['/help', '/settings'].includes(url.pathname.replace(/\/$/, ''))) return;
  if (destination) redirect(307, destination);
  if (!signedIn && url.pathname === '/') {
    const tool = resolveTool(url.searchParams.get('tool'), true);
    if (tool) redirect(307, `/login?tool=${tool.id}`);
  }
}
