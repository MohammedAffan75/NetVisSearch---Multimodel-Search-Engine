import axios from 'axios';

// Default: go through the Vite dev proxy (/api → http://127.0.0.1:8000).
// This avoids CORS problems and hard-coded server IPs. Override with VITE_API_URL
// (e.g. http://localhost:8000) only if the backend runs somewhere else.
const BASE = (import.meta.env.VITE_API_URL || "/api").replace(/\/+$/, "");

const http = axios.create({ baseURL: BASE });

/* ── Security token (JWT) ─────────────────────────────────────────────────
   Stored in localStorage, sent as "Authorization: Bearer …" on every call.
   A 401 from the backend means the token expired → sign the user out. */
const TOKEN_KEY = "nv_token";
const USER_KEY = "nv_user";
const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};
export const getToken = () => store.get(TOKEN_KEY);
export const getUser = () => { try { return JSON.parse(store.get(USER_KEY) || "null"); } catch { return null; } };
const saveSession = ({ token, user }) => { store.set(TOKEN_KEY, token); store.set(USER_KEY, JSON.stringify(user)); };
export const signOut = () => {
    store.set(TOKEN_KEY, null); store.set(USER_KEY, null);
    window.dispatchEvent(new Event("nv:logout"));
};

http.interceptors.request.use((cfg) => {
    const t = getToken();
    if (t) cfg.headers.Authorization = `Bearer ${t}`;
    return cfg;
});
http.interceptors.response.use(undefined, (err) => {
    if (err.response?.status === 401 && getToken() && !err.config?.url?.startsWith("/auth/")) signOut();
    return Promise.reject(err);
});

export const login = async (email, password) => { const { data } = await http.post(`/auth/login`, { email, password }); saveSession(data); return data.user; };
export const signup = async (email, password) => { const { data } = await http.post(`/auth/signup`, { email, password }); saveSession(data); return data.user; };

/**
 * Dynamic data input: fetch a file from a web link and index it.
 */
export const importUrl = (url) => http.post(`/import-url`, { url });

/**
 * Turn an axios error into a human-readable message.
 */
export const errorMessage = (err, fallback = "Something went wrong") => {
    if (!err) return fallback;
    if (err.response) {
        const detail = err.response.data?.detail;
        if (typeof detail === "string") return detail;
        if (Array.isArray(detail)) return detail.map(d => d.msg || JSON.stringify(d)).join("; ");
        if (err.response.status === 502 || err.response.status === 504) {
            return "Backend is not reachable. Start it with: python -m backend.api";
        }
        return `${fallback} (HTTP ${err.response.status})`;
    }
    if (err.request) return "Cannot reach the backend. Is it running on http://127.0.0.1:8000 ?";
    return err.message || fallback;
};

/**
 * Search documents using semantic vector search.
 */
export const searchDocs = (query, topK = 12, types = []) => {
    const params = { q: query, top_k: topK };
    if (types.length) params.types = types.join(',');
    return http.get(`/search`, { params });
};

/**
 * List every indexed document (newest first).
 */
export const listDocuments = () => http.get(`/documents`);

/**
 * Delete several documents at once.
 */
export const deleteMany = (ids) => http.post(`/documents/delete`, { ids });

/**
 * Upload a file and trigger the ingestion pipeline.
 * (Let the browser set the multipart boundary — never set Content-Type by hand.)
 */
export const uploadFile = (file, onProgress) => {
    const formData = new FormData();
    formData.append('file', file);
    return http.post(`/upload`, formData, {
        onUploadProgress: (e) => {
            if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100));
        },
    });
};

/**
 * Fetch the entire entity knowledge graph.
 */
export const getFullGraph = () => http.get(`/graph`);

/**
 * Fetch database statistics (counts for docs, entities, edges).
 */
export const getStats = () => http.get(`/stats`);

/**
 * Fetch full details for a specific document by ID.
 */
export const getDocDetails = (docId) => http.get(`/document/${encodeURIComponent(docId)}`);

/**
 * Delete a document by ID.
 */
export const deleteDoc = (docId) => http.delete(`/document/${encodeURIComponent(docId)}`);

/**
 * Resolve a backend-relative URL (/files/..., /thumbnail/...) to a browser URL.
 */
export const fileUrl = (url) => {
    if (!url) return "";
    if (/^https?:\/\//i.test(url)) return url;
    // <img>/<a> can't send headers, so protected files carry the token in the query
    const t = getToken();
    const full = `${BASE}${url.startsWith("/") ? "" : "/"}${url}`;
    return t ? `${full}${full.includes("?") ? "&" : "?"}token=${encodeURIComponent(t)}` : full;
};

/* ── Google Photos (Picker API) ─────────────────────────────────────────── */
export const googleConfig = () => http.get(`/google-photos/config`);
export const googleSession = (access_token) => http.post(`/google-photos/session`, { access_token });
export const googlePoll = (access_token, session_id) => http.post(`/google-photos/poll`, { access_token, session_id });
export const googleImport = (access_token, session_id) => http.post(`/google-photos/import`, { access_token, session_id });

/** Ask Google for an access token in a popup (Google Identity Services). */
let gisLoading;
const loadGis = () => (gisLoading ||= new Promise((ok, fail) => {
        const s = document.createElement("script");
        s.src = "https://accounts.google.com/gsi/client";
        s.onload = ok; s.onerror = () => { gisLoading = null; fail(new Error("Could not load Google sign-in")); };
        document.head.appendChild(s);
    }));
export const googleAccessToken = (clientId, scope) =>
    loadGis().then(() => new Promise((ok, fail) => {
        window.google.accounts.oauth2.initTokenClient({
            client_id: clientId, scope,
            callback: (r) => (r.access_token ? ok(r.access_token) : fail(new Error(r.error_description || "Google sign-in cancelled"))),
            error_callback: (e) => fail(new Error(e?.message || "Google sign-in cancelled")),
        }).requestAccessToken();
    }));
googleAccessToken.preload = () => loadGis().catch(() => {});
