export const workspaceGroups = [
  {
    label: '资料库',
    tools: [
      { id: 'notebooks', label: '笔记本', load: () => import('../routes/notebooks/+page.svelte') },
      { id: 'tags', label: '标签库', load: () => import('../routes/tags/+page.svelte') },
      { id: 'resources', label: '资源库', load: () => import('../routes/resources/+page.svelte') },
    ],
  },
  {
    label: '数据',
    tools: [
      { id: 'stats', label: '统计', load: () => import('../routes/stats/+page.svelte') },
      { id: 'import', label: '导入', load: () => import('../routes/import/+page.svelte') },
      { id: 'export', label: '导出', load: () => import('../routes/export/+page.svelte') },
    ],
  },
  {
    label: '账户',
    tools: [
      { id: 'profile', label: '个人信息', load: () => import('../routes/profile/+page.svelte') },
      { id: 'settings', label: '设置', load: () => import('../routes/settings/+page.svelte') },
      { id: 'help', label: '帮助', load: () => import('../routes/help/+page.svelte') },
      { id: 'users', label: '用户管理', path: '/admin/users', adminOnly: true, load: () => import('../routes/admin/users/+page.svelte') },
    ],
  },
];

const tools = workspaceGroups.flatMap((group) => group.tools);

export function resolveTool(id, isAdmin) {
  return tools.find((tool) => tool.id === id && (!tool.adminOnly || isAdmin));
}

export function workspaceHref(url, toolId) {
  const params = new URLSearchParams(url.search);
  params.delete('note');
  if (toolId) params.set('tool', toolId);
  else params.delete('tool');
  return '/' + (params.size ? `?${params}` : '');
}

export function legacyWorkspaceHref(url) {
  const path = url.pathname.replace(/\/$/, '');
  const tool = tools.find((item) => (item.path || `/${item.id}`) === path);
  return tool ? workspaceHref(url, tool.id) : null;
}

export function workspaceAfterLogin(user, search) {
  if (user?.must_change_password) return '/?tool=profile';
  const requested = new URLSearchParams(search).get('tool');
  const tool = resolveTool(requested, user?.is_admin);
  return tool ? `/?tool=${tool.id}` : '/';
}
