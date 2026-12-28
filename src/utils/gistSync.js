const SYNC_CFG_KEY = 'stepgrid_gist_sync_v1';
const GIST_FILENAME = 'stepgrid-data.json';

export function loadSyncConfig() {
  try {
    const raw = localStorage.getItem(SYNC_CFG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.token === 'string' && parsed.token.trim()) {
      return {
        token: parsed.token.trim(),
        gistId: typeof parsed.gistId === 'string' ? parsed.gistId.trim() : '',
        lastRemoteUpdatedAt: Number(parsed.lastRemoteUpdatedAt) || 0,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function saveSyncConfig(cfg) {
  try {
    if (!cfg) {
      localStorage.removeItem(SYNC_CFG_KEY);
    } else {
      localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(cfg));
    }
  } catch {
    // Ignore storage errors
  }
}

function buildHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
}

export async function createSyncGist(token, pages) {
  const updatedAt = Date.now();
  const payload = { app: 'StepGrid', updatedAt, pages };
  const res = await fetch('https://api.github.com/gists', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({
      description: 'StepGrid Auto-Sync Data (private)',
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(payload, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(res.status === 401 ? 'Invalid GitHub token.' : `GitHub error (${res.status}).`);
  }
  const data = await res.json();
  return { gistId: data.id, updatedAt };
}

export async function pushSyncGist(token, gistId, pages, updatedAt = Date.now()) {
  const payload = { app: 'StepGrid', updatedAt, pages };
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    method: 'PATCH',
    headers: buildHeaders(token),
    body: JSON.stringify({
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(payload, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    if (res.status === 401) throw new Error('Invalid GitHub token.');
    if (res.status === 404) throw new Error('Sync Code (Gist ID) not found.');
    throw new Error(`Sync push failed (${res.status}).`);
  }
  return { updatedAt };
}

export async function pullSyncGist(token, gistId) {
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    method: 'GET',
    headers: buildHeaders(token),
    cache: 'no-store',
  });
  if (!res.ok) {
    if (res.status === 401) throw new Error('Invalid GitHub token.');
    if (res.status === 404) throw new Error('Sync Code (Gist ID) not found.');
    throw new Error(`Sync pull failed (${res.status}).`);
  }
  const data = await res.json();
  const file = data.files?.[GIST_FILENAME];
  if (!file) {
    throw new Error('No StepGrid data found in this Gist.');
  }
  const rawContent = file.truncated
    ? await (await fetch(file.raw_url)).text()
    : file.content;
  const parsed = JSON.parse(rawContent);
  return {
    pages: Array.isArray(parsed) ? parsed : parsed?.pages,
    updatedAt: Number(parsed?.updatedAt) || new Date(data.updated_at).getTime() || 0,
  };
}
