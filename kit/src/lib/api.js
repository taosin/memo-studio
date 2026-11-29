const API_BASE = "/api";

function getToken() {
  try {
    return localStorage.getItem("token") || "";
  } catch {
    return "";
  }
}

function requireToken() {
  const t = getToken();
  if (!t) throw new Error("未登录");
  return t;
}

async function responseError(res, fallback, token) {
  const payload = await res.json().catch(() => ({}));
  const error = new Error(payload.error || `${fallback}(${res.status})`);
  error.status = res.status;
  if (res.status === 401 && token && getToken() === token) {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('memo-auth-expiring'));
    try { localStorage.removeItem('token'); localStorage.removeItem('user'); } catch {}
    if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
      window.location.assign('/login?expired=1');
    }
  }
  return error;
}

async function jsonFetch(path, options = {}) {
  // always attempt to read token via getToken (works in Node tests where window is undefined but global.localStorage is mocked)
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    throw await responseError(res, '请求失败', token);
  }
  const body = await res.json();
  if (options.method && options.method !== 'GET') notifyWorkspaceWrite(path.split('/')[1], token);
  return body;
}

function notifyWorkspaceWrite(collection, token) {
  if (typeof window === 'undefined' || !token || token !== getToken()) return;
  if (collection === 'memos') {
    window.dispatchEvent(new Event('memo-workspace-note-updated'));
  } else if (['tags', 'notebooks', 'resources', 'import'].includes(collection)) {
    window.dispatchEvent(new CustomEvent('memo-workspace-content-updated', { detail: { collection } }));
  }
}

export const api = {
  async login(username, password) {
    return jsonFetch("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
  },
  async logout() {
    // 无需请求后端：清 token 即可
    try {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
    } catch {}
    return true;
  },
  async me() {
    return jsonFetch("/users/me", { method: "GET" });
  },
  async updateMe({ username, email }) {
    return jsonFetch("/users/me", {
      method: "PUT",
      body: JSON.stringify({ username, email }),
    });
  },
  async changePassword({ old_password, new_password }) {
    return jsonFetch("/users/me/password", {
      method: "PUT",
      body: JSON.stringify({ old_password, new_password }),
    });
  },
  async adminListUsers() {
    return jsonFetch("/users", { method: "GET" });
  },
  async adminCreateUser(payload) {
    return jsonFetch("/users", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  async adminUpdateUser(id, payload) {
    return jsonFetch(`/users/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },
  async adminDeleteUser(id) {
    return jsonFetch(`/users/${id}`, { method: "DELETE" });
  },
  async listNotes({ limit, offset, q, tag } = {}) {
    // 迁移到 memos（需要登录）
    requireToken();
    const params = new URLSearchParams();
    if (limit !== undefined) params.set('limit', String(limit));
    if (offset !== undefined) params.set('offset', String(offset));
    if (q) params.set('q', q);
    if (tag) {
      params.set('tag', tag);
      params.set('tag_mode', 'exact');
    }
    const query = params.toString();
    return jsonFetch(`/memos${query ? `?${query}` : ''}`);
  },
  async createNote({ content, tags = [] }) {
    requireToken();
    return jsonFetch("/memos", {
      method: "POST",
      body: JSON.stringify({
        title: "",
        content,
        tags,
        pinned: false,
        content_type: "markdown",
        resource_ids: [],
      }),
    });
  },
  async getNote(id) {
    requireToken();
    return jsonFetch(`/notes/${id}`);
  },
  async updateNote(id, { title, content, tags, pinned, resource_ids, notebook_ids }) {
    requireToken();
    return jsonFetch(`/memos/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        title, content, tags, pinned, resource_ids, notebook_ids,
      }),
    });
  },
  async deleteNote(id) {
    requireToken();
    return jsonFetch(`/memos/${id}`, { method: "DELETE" });
  },
  async search(q) {
    requireToken();
    const qp = new URLSearchParams({ q: q || "", limit: "50", offset: "0" });
    return jsonFetch(`/memos?${qp.toString()}`, { method: "GET" });
  },
  async listTags(withCount = true) {
    const qp = new URLSearchParams(withCount ? { withCount: "1" } : {});
    return jsonFetch(`/tags?${qp.toString()}`, { method: "GET" });
  },
  async createTag({ name, color }) {
    requireToken();
    return jsonFetch("/tags", {
      method: "POST",
      body: JSON.stringify({ name: name || "", color: color || "" }),
    });
  },
  async updateTag(id, { name, color }) {
    requireToken();
    return jsonFetch(`/tags/${id}`, {
      method: "PUT",
      body: JSON.stringify({ name: name || "", color: color || "" }),
    });
  },
  async deleteTag(id) {
    requireToken();
    return jsonFetch(`/tags/${id}`, { method: "DELETE" });
  },
  async mergeTags(sourceId, targetId) {
    requireToken();
    return jsonFetch("/tags/merge", {
      method: "POST",
      body: JSON.stringify({ sourceId, targetId }),
    });
  },
  async listResources(limit = 20, offset = 0) {
    requireToken();
    const qp = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    return jsonFetch(`/resources?${qp.toString()}`, { method: "GET" });
  },
  async getResourceBlob(id) {
    const token = requireToken();
    const res = await fetch(`${API_BASE}/resources/${id}/content`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw await responseError(res, '下载失败', token);
    }
    return res.blob();
  },
  async deleteResource(id) {
    requireToken();
    return jsonFetch(`/resources/${id}`, { method: "DELETE" });
  },
  async uploadResource(file) {
    const token = requireToken();
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_BASE}/resources`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    if (!res.ok) {
      throw await responseError(res, '上传失败', token);
    }
    const resource = await res.json();
    notifyWorkspaceWrite('resources', token);
    return resource;
  },
  async randomReview({ limit = 1, tag = "", days = 0 } = {}) {
    requireToken();
    const qp = new URLSearchParams({
      limit: String(limit),
      tag: tag || "",
      days: String(days || 0),
    });
    return jsonFetch(`/review/random?${qp.toString()}`, { method: "GET" });
  },
  // 笔记本
  async listNotebooks() {
    requireToken();
    return jsonFetch("/notebooks", { method: "GET" });
  },
  async getNotebook(id) {
    requireToken();
    return jsonFetch(`/notebooks/${id}`, { method: "GET" });
  },
  async createNotebook({ name, color, sort_order = 0 }) {
    requireToken();
    return jsonFetch("/notebooks", {
      method: "POST",
      body: JSON.stringify({
        name: name || "",
        color: color || "",
        sort_order,
      }),
    });
  },
  async updateNotebook(id, { name, color, sort_order }) {
    requireToken();
    return jsonFetch(`/notebooks/${id}`, {
      method: "PUT",
      body: JSON.stringify({ name, color, sort_order }),
    });
  },
  async deleteNotebook(id) {
    requireToken();
    return jsonFetch(`/notebooks/${id}`, { method: "DELETE" });
  },
  async listNotebookNotes(id, limit = 50, offset = 0) {
    requireToken();
    const qp = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    return jsonFetch(`/notebooks/${id}/notes?${qp.toString()}`, {
      method: "GET",
    });
  },
  // 统计
  async getStats() {
    requireToken();
    return jsonFetch("/stats", { method: "GET" });
  },
  // 导出：format=json 返回 JSON 对象；format=markdown 返回 { blob, filename }
  async exportNotes(format = "json", limit = 500) {
    requireToken();
    const qp = new URLSearchParams({
      format: format === "markdown" ? "markdown" : "json",
      limit: String(limit),
    });
    const token = getToken();
    const res = await fetch(`${API_BASE}/export?${qp.toString()}`, {
      method: "GET",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw await responseError(res, '导出失败', token);
    }
    if (format === "markdown") {
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") || "";
      const m = disposition.match(/filename=(.+)/);
      const filename = m ? m[1].replace(/^["']|["']$/g, "") : "memo-export.md";
      return { blob, filename };
    }
    return res.json();
  },
  // 导入
  async importNotes(value) {
    requireToken();
    const notes = Array.isArray(value) ? value : value?.notes;
    if (!Array.isArray(notes)) throw new Error('请输入笔记数组或包含 notes 数组的导出文件');
    if (notes.length > 2000) throw new Error('单次导入最多 2000 条笔记');
    const items = notes.map((note, i) => {
      const invalid = () => new Error(`第 ${i + 1} 条笔记格式错误，请检查正文、标签和时间字段`);
      if (!note || typeof note !== 'object' || Array.isArray(note)) throw invalid();
      const item = {};
      for (const key of ['title', 'content', 'created_at', 'updated_at', 'content_type']) {
        if (note[key] !== undefined) {
          if (typeof note[key] !== 'string') throw invalid();
          item[key] = note[key];
        }
      }
      if (note.pinned !== undefined) {
        if (typeof note.pinned !== 'boolean') throw invalid();
        item.pinned = note.pinned;
      }
      if (note.tags != null && !Array.isArray(note.tags)) throw invalid();
      item.tags = [...new Set((note.tags || []).map((tag) => {
        const name = typeof tag === 'string' ? tag : tag?.name;
        if (typeof name !== 'string') throw invalid();
        return name.trim();
      }).filter(Boolean))];
      return item;
    });
    return jsonFetch("/import", {
      method: "POST",
      body: JSON.stringify({ notes: items }),
    });
  },
};
