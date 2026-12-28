// Employee software API client — company MongoDB backend (Render).
// The token stays in localStorage; a 401 response clears it.
const RAW_BASE =
  import.meta.env.VITE_API_BASE_URL ||
  'https://shri-vinayak-engineering-solution.onrender.com/api';
// The base may already end with /api — only normalize trailing slashes;
// endpoints are appended as /employee/...
export const API_BASE = RAW_BASE.replace(/\/+$/, '');

const TOKEN_KEY = 'sv_employee_token';

export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
};
export const hasToken = () => Boolean(getToken());
export const setToken = (token) => {
  try { if (token) localStorage.setItem(TOKEN_KEY, token); } catch { /* ignore */ }
};
export const clearToken = () => {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
};

export class ApiError extends Error {
  constructor(message, { status = 0, network = false } = {}) {
    super(message);
    this.status = status;
    this.network = network;
  }
}

export async function apiFetch(path, { method = 'GET', body, auth = true } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(auth && getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    // The free Render server may be asleep, or the internet may be down.
    throw new ApiError('The server is waking up, please wait and try again…', { network: true });
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty response */ }
  if (!res.ok) {
    // A 401 means the session is over (disconnected / password changed
    // elsewhere) — except change-password, where 401 = wrong current
    // password and the user must stay logged in.
    if (res.status === 401 && !path.includes('/auth/change-password')) clearToken();
    throw new ApiError(
      data?.message || data?.error || `Server error (${res.status}). Please try again.`,
      { status: res.status },
    );
  }
  return data;
}

export async function login(email, password) {
  const data = await apiFetch('/employee/auth/login', {
    method: 'POST', auth: false, body: { email: email.trim(), password },
  });
  setToken(data.token);
  return data;
}

export async function register(profile) {
  const data = await apiFetch('/employee/auth/register', {
    method: 'POST', auth: false, body: profile,
  });
  setToken(data.token);
  return data;
}

export function logout() {
  clearToken();
}

// Change own password. The server disconnects other sessions and returns
// a fresh token so this device stays logged in.
export async function changePassword(currentPassword, newPassword) {
  const data = await apiFetch('/employee/auth/change-password', {
    method: 'POST', body: { currentPassword, newPassword },
  });
  if (data.token) setToken(data.token);
  return data;
}

// Admin only: set a new password for an employee (disconnects them).
export const adminResetPassword = (uid, newPassword) =>
  apiFetch('/employee/admin/reset-password', {
    method: 'POST', body: { uid, newPassword },
  });

// Admin only: force-logout a user on their next request.
export const adminDisconnect = (uid) =>
  apiFetch('/employee/admin/disconnect', {
    method: 'POST', body: { uid },
  });

export const fetchState = () => apiFetch('/employee/state');

export const syncState = (payload) =>
  apiFetch('/employee/sync', { method: 'POST', body: payload });

// If Cloudinary is not configured, the backend returns 501 — the caller keeps a data URL fallback.
export async function uploadPhoto(dataUrl, folder = 'employee') {
  const data = await apiFetch('/employee/upload-photo', {
    method: 'POST', body: { dataUrl, folder },
  });
  return data.url;
}
