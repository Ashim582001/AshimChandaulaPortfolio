import { validatePortfolioContent, validateUploadMetadata, validateUploadSignature } from "./content-schema.mjs";

const SESSION_COOKIE = "__Host-portfolio-admin-session";
const STATE_COOKIE = "__Host-portfolio-oauth-state";
const SESSION_SECONDS = 8 * 60 * 60;
const STATE_SECONDS = 10 * 60;
const API_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...API_HEADERS, ...headers } });
}

function cookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return "";
}

function cookieHeader(name, value, maxAge, sameSite = "Strict") {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=${sameSite}`;
}

function redirectWithCookies(location, cookies) {
  const headers = new Headers({ location, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  cookies.forEach((value) => headers.append("set-cookie", value));
  return new Response(null, { status: 302, headers });
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function fromBase64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function randomToken(size = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return base64url(bytes);
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function signSession(session, secret) {
  const payload = base64url(new TextEncoder().encode(JSON.stringify(session)));
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(payload));
  return `${payload}.${base64url(new Uint8Array(signature))}`;
}

async function readSession(request, env) {
  if (!env.SESSION_SECRET || !env.GITHUB_ALLOWED_USER_ID) return null;
  const token = cookie(request, SESSION_COOKIE);
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;
  try {
    const valid = await crypto.subtle.verify("HMAC", await hmacKey(env.SESSION_SECRET), fromBase64url(signature), new TextEncoder().encode(payload));
    if (!valid) return null;
    const session = JSON.parse(new TextDecoder().decode(fromBase64url(payload)));
    if (session.exp <= Math.floor(Date.now() / 1000) || String(session.userId) !== String(env.GITHUB_ALLOWED_USER_ID)) return null;
    return session;
  } catch {
    return null;
  }
}

function localOrigin(origin) {
  try {
    const url = new URL(origin);
    return (url.hostname === "localhost" || url.hostname === "127.0.0.1") && url.protocol === "http:";
  } catch {
    return false;
  }
}

function expectedOrigin(request, env) {
  const actual = new URL(request.url).origin;
  if (localOrigin(actual)) return actual;
  try { return new URL(env.APP_ORIGIN || "").origin; } catch { return ""; }
}

function originAllowed(request, env) {
  const actual = new URL(request.url).origin;
  return Boolean(expectedOrigin(request, env)) && actual === expectedOrigin(request, env);
}

function adminPageHeaders(headers) {
  const next = new Headers(headers);
  next.set("cache-control", "no-store");
  next.set("x-content-type-options", "nosniff");
  next.set("referrer-policy", "no-referrer");
  next.set("x-frame-options", "DENY");
  next.set("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self' https://github.com; frame-ancestors 'none'");
  return next;
}

function unavailableAuth(env) {
  return !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.GITHUB_ALLOWED_USER_ID || !/^\d+$/.test(String(env.GITHUB_ALLOWED_USER_ID)) || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32 || !env.APP_ORIGIN;
}

async function beginLogin(request, env) {
  if (unavailableAuth(env) || !originAllowed(request, env)) return json({ error: "Admin login is not configured for this origin." }, 503);
  const state = randomToken(32);
  const verifier = randomToken(48);
  const challengeBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = base64url(new Uint8Array(challengeBytes));
  const stateData = base64url(new TextEncoder().encode(JSON.stringify({ state, verifier, created: Date.now() })));
  const callback = `${expectedOrigin(request, env)}/auth/callback`;
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  authorize.searchParams.set("allow_signup", "false");
  authorize.searchParams.set("redirect_uri", callback);
  authorize.searchParams.set("scope", "read:user");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "S256");
  return new Response(null, {
    status: 302,
    headers: {
      location: authorize.href,
      "cache-control": "no-store",
      "set-cookie": cookieHeader(STATE_COOKIE, stateData, STATE_SECONDS, "Lax"),
      "referrer-policy": "no-referrer",
    },
  });
}

async function finishLogin(request, env) {
  if (unavailableAuth(env) || !originAllowed(request, env)) return json({ error: "Admin login is not configured for this origin." }, 503);
  const url = new URL(request.url);
  const returnedState = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const stateToken = cookie(request, STATE_COOKIE);
  let stateData;
  try {
    stateData = JSON.parse(new TextDecoder().decode(fromBase64url(stateToken)));
  } catch {
    stateData = null;
  }
  const clearState = cookieHeader(STATE_COOKIE, "", 0, "Lax");
  if (!code || !stateData || !returnedState || returnedState !== stateData.state || Date.now() - stateData.created > STATE_SECONDS * 1000) {
    return new Response(null, { status: 302, headers: { location: "/admin?error=oauth_state", "set-cookie": clearState, "cache-control": "no-store" } });
  }

  try {
    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json", "user-agent": "Ashim-Portfolio-Admin" },
      body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${expectedOrigin(request, env)}/auth/callback`, code_verifier: stateData.verifier }),
    });
    if (!tokenResponse.ok) throw new Error("OAuth exchange rejected");
    const tokenData = await tokenResponse.json();
    if (!tokenData.access_token) throw new Error("OAuth token unavailable");
    const accountResponse = await fetch("https://api.github.com/user", {
      headers: { authorization: `Bearer ${tokenData.access_token}`, accept: "application/vnd.github+json", "user-agent": "Ashim-Portfolio-Admin" },
    });
    if (!accountResponse.ok) throw new Error("GitHub identity unavailable");
    const account = await accountResponse.json();
    if (String(account.id) !== String(env.GITHUB_ALLOWED_USER_ID)) {
      return redirectWithCookies("/admin?error=unauthorized", [clearState, cookieHeader(SESSION_COOKIE, "", 0)]);
    }
    const session = { userId: account.id, login: String(account.login || ""), csrf: randomToken(32), exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS };
    const signed = await signSession(session, env.SESSION_SECRET);
    return redirectWithCookies("/admin", [clearState, cookieHeader(SESSION_COOKIE, signed, SESSION_SECONDS)]);
  } catch {
    return new Response(null, { status: 302, headers: { location: "/admin?error=oauth_failed", "set-cookie": clearState, "cache-control": "no-store" } });
  }
}

async function serveContent(request, env) {
  if (publishingConfig(env)) {
    try {
      const owner = encodeURIComponent(env.GITHUB_REPO_OWNER);
      const repo = encodeURIComponent(env.GITHUB_REPO_NAME);
      const branch = encodeURIComponent(env.GITHUB_BRANCH);
      const ref = await githubApi(env, `/repos/${owner}/${repo}/git/ref/heads/${branch}`);
      const sourceCommit = ref.object?.sha;
      if (!sourceCommit) return json({ error: "GitHub did not return the current portfolio revision." }, 502);
      const file = await githubApi(env, `/repos/${owner}/${repo}/contents/portfolio-content.json?ref=${encodeURIComponent(sourceCommit)}`);
      if (file.encoding !== "base64" || typeof file.content !== "string") return json({ error: "GitHub portfolio content could not be decoded." }, 502);
      const binary = atob(file.content.replace(/\s/g, ""));
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      const content = JSON.parse(new TextDecoder().decode(bytes));
      const result = validatePortfolioContent(content);
      return result.ok ? json(content, 200, { "x-portfolio-source-commit": sourceCommit }) : json({ error: "GitHub portfolio content failed validation." }, 500);
    } catch {
      return json({ error: "The latest portfolio content could not be loaded from GitHub." }, 503);
    }
  }
  const assetRequest = new Request(new URL("/portfolio-content.json", request.url), { headers: { accept: "application/json" } });
  const response = await env.ASSETS.fetch(assetRequest);
  if (!response.ok) return json({ error: "Portfolio content is unavailable." }, 503);
  try {
    const content = await response.json();
    const result = validatePortfolioContent(content);
    return result.ok ? json(content) : json({ error: "Portfolio content failed validation." }, 500);
  } catch {
    return json({ error: "Portfolio content is invalid JSON." }, 500);
  }
}

async function readBoundedBody(request, limit) {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > limit) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}


const MAX_PUBLISH_BODY = 36 * 1024 * 1024;
const MAX_UPLOAD_FILES = 30;
const MAX_UPLOAD_TOTAL = 32 * 1024 * 1024;

function publishingConfig(env) {
  return Boolean(env.GITHUB_TOKEN && /^[A-Za-z0-9-]+$/.test(env.GITHUB_REPO_OWNER || "") && /^[A-Za-z0-9_.-]+$/.test(env.GITHUB_REPO_NAME || "") && /^[A-Za-z0-9._/-]+$/.test(env.GITHUB_BRANCH || "") && !String(env.GITHUB_BRANCH || "").includes(".."));
}

async function githubApi(env, path, { method = "GET", body } = {}) {
  const headers = {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${env.GITHUB_TOKEN}`,
    "user-agent": "Ashim-Portfolio-Admin",
    "x-github-api-version": "2022-11-28",
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  let response;
  try {
    response = await fetch(`https://api.github.com${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch {
    throw new Error("GitHub could not be reached. No changes were published.");
  }
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { /* Use a safe status message below. */ }
  if (!response.ok) {
    if (response.status === 409 || response.status === 422) throw Object.assign(new Error("The GitHub branch changed or rejected this commit. Reload the dashboard and try again."), { status: 409 });
    if (response.status === 401 || response.status === 403) throw new Error("GitHub denied repository access. Check the repository-scoped token permissions and rate limit.");
    if (response.status === 404) throw new Error("The configured GitHub repository or branch was not found.");
    throw new Error(`GitHub request failed (${response.status}). No changes were published.`);
  }
  return data;
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary);
}

function collectManagedAssetPaths(value, found = new Set()) {
  if (!value || typeof value !== "object") return found;
  if (typeof value.path === "string" && value.path.startsWith("assets/uploads/")) found.add(value.path);
  if (Array.isArray(value)) value.forEach((item) => collectManagedAssetPaths(item, found));
  else Object.values(value).forEach((item) => collectManagedAssetPaths(item, found));
  return found;
}

function safeSlug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "portfolio";
}

async function prepareUploads(form, content, manifest) {
  if (!Array.isArray(manifest) || manifest.length > MAX_UPLOAD_FILES) throw new Error("Upload manifest is invalid or contains too many files.");
  const seenKeys = new Set();
  const singleTargets = new Set();
  const assets = [];
  let total = 0;
  const galleryAdds = new Map();
  for (const entry of manifest) {
    if (!entry || typeof entry.key !== "string" || !/^[a-z0-9_-]{1,80}$/.test(entry.key) || seenKeys.has(entry.key)) throw new Error("Upload manifest contains an invalid or duplicate file key.");
    seenKeys.add(entry.key);
    const fileField = `file:${entry.key}`;
    const matches = form.getAll(fileField);
    if (matches.length !== 1 || !matches[0] || typeof matches[0].arrayBuffer !== "function") throw new Error("An upload is missing or duplicated.");
    const file = matches[0];
    const target = entry.target;
    const isResume = target === "resume";
    if (!(target === "profile" || isResume || (typeof target === "string" && /^(project-cover|project-gallery):[a-z0-9][a-z0-9_-]{0,79}$/.test(target)))) throw new Error("Upload destination is not allowed.");
    if (target === "profile" || isResume || target.startsWith("project-cover:")) {
      if (singleTargets.has(target)) throw new Error("Only one file can replace each profile, resume, or project cover in one publish.");
      singleTargets.add(target);
    }
    if (isResume !== (file.type === "application/pdf")) throw new Error("Resume uploads must be PDFs and image destinations must be images.");
    const metadata = validateUploadMetadata(file.type, file.name, file.size);
    if (!metadata.ok) throw new Error(metadata.error);
    total += file.size;
    if (total > MAX_UPLOAD_TOTAL) throw new Error("Uploads must total 32 MB or less per publish.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!validateUploadSignature(file.type, bytes)) throw new Error("A file's content does not match its declared type.");
    const extension = file.name.split(".").pop().toLowerCase();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hash = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    let folder;
    let base;
    if (target === "profile") { folder = "profile"; base = "profile"; content.about.profileImage = `assets/uploads/${folder}/${base}-${hash.slice(0, 20)}.${extension}`; }
    else if (isResume) { folder = "resume"; base = "resume"; content.contact.resume.path = `assets/uploads/${folder}/${base}-${hash.slice(0, 20)}.${extension}`; }
    else {
      const [kind, projectId] = target.split(":");
      const project = content.showcase.projects.find((item) => item.id === projectId);
      if (!project) throw new Error("An upload references a project that no longer exists.");
      folder = `projects/${safeSlug(projectId)}`;
      base = kind === "project-cover" ? "cover" : `gallery-${hash.slice(0, 12)}`;
      if (kind === "project-cover") project.coverImage.path = `assets/uploads/${folder}/${base}-${hash.slice(0, 20)}.${extension}`;
      else {
        galleryAdds.set(projectId, (galleryAdds.get(projectId) || 0) + 1);
        project.galleryImages.push({ id: `${safeSlug(projectId)}-${hash.slice(0, 12)}-${randomToken(6).toLowerCase()}`, path: `assets/uploads/${folder}/${base}-${hash.slice(0, 20)}.${extension}`, alt: `${project.title} gallery image` });
      }
    }
    const path = target === "profile" ? content.about.profileImage : isResume ? content.contact.resume.path : (() => {
      const projectId = target.split(":")[1];
      const project = content.showcase.projects.find((item) => item.id === projectId);
      return target.startsWith("project-cover:") ? project.coverImage.path : project.galleryImages.at(-1).path;
    })();
    assets.push({ path, bytes });
  }
  for (const [projectId, count] of galleryAdds) {
    const project = content.showcase.projects.find((item) => item.id === projectId);
    if (project.galleryImages.length > 24 || count > 24) throw new Error("Each project can have at most 24 gallery images.");
  }
  for (const [name] of form.entries()) {
    if (name !== "content" && name !== "uploads" && name !== "baseCommit" && !name.startsWith("file:")) throw new Error("Unexpected form field.");
    if (name.startsWith("file:") && !seenKeys.has(name.slice(5))) throw new Error("An unlisted upload was supplied.");
  }
  return assets;
}

async function publishToGitHub(content, assets, env, expectedBase) {
  if (!publishingConfig(env)) throw Object.assign(new Error("Publishing is not configured yet. Add the repository-scoped GITHUB_TOKEN secret and repository settings."), { status: 503 });
  const owner = encodeURIComponent(env.GITHUB_REPO_OWNER);
  const repo = encodeURIComponent(env.GITHUB_REPO_NAME);
  const branch = encodeURIComponent(env.GITHUB_BRANCH);
  const basePath = `/repos/${owner}/${repo}`;
  const ref = await githubApi(env, `${basePath}/git/ref/heads/${branch}`);
  const baseSha = ref.object?.sha;
  if (!baseSha) throw new Error("GitHub did not return the current branch commit.");
  if (baseSha !== expectedBase) throw Object.assign(new Error("The portfolio changed on GitHub since this dashboard loaded it. Reload the latest content before publishing."), { status: 409 });
  const baseCommit = await githubApi(env, `${basePath}/git/commits/${encodeURIComponent(baseSha)}`);
  const baseTreeSha = baseCommit.tree?.sha;
  if (!baseTreeSha) throw new Error("GitHub did not return the current content tree.");
  const currentTree = await githubApi(env, `${basePath}/git/trees/${encodeURIComponent(baseTreeSha)}?recursive=1`);
  if (currentTree.truncated) throw new Error("The repository tree is too large for safe unused-image cleanup. No changes were published.");

  const tree = [];
  const contentBytes = new TextEncoder().encode(`${JSON.stringify(content, null, 2)}\n`);
  const uniqueAssets = [...new Map(assets.map((asset) => [asset.path, asset])).values()];
  const blobs = [{ path: "portfolio-content.json", bytes: contentBytes }, ...uniqueAssets];
  for (const blob of blobs) {
    const created = await githubApi(env, `${basePath}/git/blobs`, { method: "POST", body: { content: bytesToBase64(blob.bytes), encoding: "base64" } });
    if (!created.sha) throw new Error("GitHub did not create an upload blob.");
    tree.push({ path: blob.path, mode: "100644", type: "blob", sha: created.sha });
  }
  const referenced = collectManagedAssetPaths(content);
  for (const item of currentTree.tree || []) {
    if (item.type === "blob" && item.path.startsWith("assets/uploads/") && !referenced.has(item.path)) tree.push({ path: item.path, mode: "100644", type: "blob", sha: null });
  }
  const nextTree = await githubApi(env, `${basePath}/git/trees`, { method: "POST", body: { base_tree: baseTreeSha, tree } });
  const commit = await githubApi(env, `${basePath}/git/commits`, { method: "POST", body: { message: "Update portfolio content from admin", tree: nextTree.sha, parents: [baseSha] } });
  if (!commit.sha) throw new Error("GitHub did not create the portfolio commit.");

  const latestRef = await githubApi(env, `${basePath}/git/ref/heads/${branch}`);
  if (latestRef.object?.sha !== baseSha) throw Object.assign(new Error("The GitHub branch changed during publishing. Nothing was applied; reload content and publish again."), { status: 409 });
  await githubApi(env, `${basePath}/git/refs/heads/${branch}`, { method: "PATCH", body: { sha: commit.sha, force: false } });
  return { sha: commit.sha, url: commit.html_url || `https://github.com/${env.GITHUB_REPO_OWNER}/${env.GITHUB_REPO_NAME}/commit/${commit.sha}`, branch: env.GITHUB_BRANCH };
}

async function publishRequest(request, env) {
  if (!publishingConfig(env)) return json({ error: "Publishing is not configured yet. The required GitHub repository settings and token are missing." }, 503);
  const bytes = await readBoundedBody(request, MAX_PUBLISH_BODY);
  if (!bytes) return json({ error: "Publish request is empty or exceeds the 36 MB request limit." }, 413);
  let form;
  try {
    const replay = new Request(request.url, { method: "POST", headers: request.headers, body: bytes });
    form = await replay.formData();
  } catch { return json({ error: "Publish request must use multipart form data." }, 400); }
  if (form.getAll("content").length !== 1 || form.getAll("uploads").length !== 1 || form.getAll("baseCommit").length !== 1) return json({ error: "Publish request must include one content document, upload manifest and source revision." }, 400);
  let content;
  let manifest;
  const expectedBase = String(form.get("baseCommit") || "");
  if (!/^[a-f0-9]{40,64}$/i.test(expectedBase)) return json({ error: "Reload the latest portfolio content before publishing." }, 409);
  try {
    content = JSON.parse(String(form.get("content")));
    manifest = JSON.parse(String(form.get("uploads")));
  } catch { return json({ error: "Content or upload manifest is invalid JSON." }, 400); }
  let assets;
  try { assets = await prepareUploads(form, content, manifest); }
  catch (error) { return json({ error: error.message || "Upload validation failed." }, 422); }
  const validation = validatePortfolioContent(content);
  if (!validation.ok) return json({ error: validation.error }, 422);
  try {
    const commit = await publishToGitHub(content, assets, env, expectedBase);
    return json({ ok: true, content, commit, deployment: { status: "submitted", message: "The commit is on the configured branch. The connected Cloudflare Workers Builds integration should pick it up; deployment completion is not verified by this Worker." } });
  } catch (error) {
    return json({ error: error.message || "Publishing failed. No changes were confirmed." }, error.status || 502);
  }
}

async function adminApi(request, env, pathname) {
  const session = await readSession(request, env);
  if (!session) return json({ error: "Authentication required." }, 401);
  if (request.method === "GET" && pathname === "/api/admin/me") return json({ user: { login: session.login }, csrfToken: session.csrf, expiresAt: session.exp });
  if (request.method === "GET" && pathname === "/api/admin/content") return serveContent(request, env);
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "GET, POST" });
  if (!originAllowed(request, env) || request.headers.get("x-csrf-token") !== session.csrf) return json({ error: "CSRF validation failed." }, 403);

  if (pathname === "/api/admin/logout") {
    return json({ ok: true }, 200, { "set-cookie": cookieHeader(SESSION_COOKIE, "", 0) });
  }
  if (pathname === "/api/admin/publish") return publishRequest(request, env);
  if (pathname === "/api/admin/content") {
    const bytes = await readBoundedBody(request, 1024 * 1024);
    if (!bytes) return json({ error: "Content file is too large or empty." }, 413);
    let content;
    try { content = JSON.parse(new TextDecoder().decode(bytes)); } catch { return json({ error: "Request body must be valid JSON." }, 400); }
    const result = validatePortfolioContent(content);
    if (!result.ok) return json({ error: result.error }, 422);
    return json({ error: "Use the atomic publish endpoint so content and uploads are saved together." }, 410);
  }
  if (pathname === "/api/admin/upload") {
    const contentType = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const fileName = request.headers.get("x-file-name") || "";
    const declaredLength = Number(request.headers.get("content-length") || 0);
    const metadata = validateUploadMetadata(contentType, fileName, declaredLength);
    if (!metadata.ok) return json({ error: metadata.error }, 422);
    const bytes = await readBoundedBody(request, 8 * 1024 * 1024);
    if (!bytes) return json({ error: "Upload is too large or empty." }, 413);
    if (!validateUploadSignature(contentType, bytes)) return json({ error: "File content does not match its declared file type." }, 422);
    return json({ error: "Standalone uploads are disabled. Select files in the dashboard and publish them with the content in one commit." }, 410);
  }
  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/admin" || pathname === "/admin/") {
      const asset = await env.ASSETS.fetch(new Request(new URL("/admin/index.html", request.url)));
      return new Response(asset.body, { status: asset.status, headers: adminPageHeaders(asset.headers) });
    }
    if (pathname.startsWith("/admin/")) return env.ASSETS.fetch(request);
    if (pathname === "/auth/login" && request.method === "GET") return beginLogin(request, env);
    if (pathname === "/auth/callback" && request.method === "GET") return finishLogin(request, env);
    if (pathname.startsWith("/auth/")) return json({ error: "Not found." }, 404);
    if (pathname.startsWith("/api/admin/")) return adminApi(request, env, pathname);
    return env.ASSETS.fetch(request);
  },
};
