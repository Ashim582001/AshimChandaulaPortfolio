import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Buffer } from "node:buffer";
import worker from "../worker/index.mjs";

const contentFixture = JSON.parse(await readFile(new URL("../portfolio-content.json", import.meta.url), "utf8"));
const env = {
  APP_ORIGIN: "https://portfolio.test",
  GITHUB_CLIENT_ID: "oauth-client",
  GITHUB_CLIENT_SECRET: "oauth-secret-test-only",
  GITHUB_ALLOWED_USER_ID: "12345",
  SESSION_SECRET: "test-session-secret-which-is-longer-than-thirty-two-bytes",
  GITHUB_TOKEN: "github-test-token-never-return-this",
  GITHUB_REPO_OWNER: "Ashim582001",
  GITHUB_REPO_NAME: "AshimChandaulaPortfolio",
  GITHUB_BRANCH: "main",
};
const png = Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,0]);
const pdf = new TextEncoder().encode("%PDF-1.7\nmock pdf content");
const BASE_SHA = "a".repeat(40);

async function authenticatedWorker({ userId = 12345, conflict = false, stale = false, existingTree = [] } = {}) {
  const state = { github: [], commits: 0, refReads: 0, patched: 0, conflict, stale, tokenSeen: false };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url === "https://github.com/login/oauth/access_token") return Response.json({ access_token: "oauth-short-lived-test-token" });
    if (url === "https://api.github.com/user") return Response.json({ id: userId, login: userId === 12345 ? "Ashim582001" : "other-user" });
    state.tokenSeen ||= url.startsWith("https://api.github.com/repos/") && new Headers(init.headers).get("authorization") === `Bearer ${env.GITHUB_TOKEN}`;
    state.github.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null });
    if (url.includes("/git/ref/heads/main")) {
      state.refReads += 1;
      return Response.json({ object: { sha: state.stale && state.refReads === 1 || state.conflict && state.refReads > 1 ? "b".repeat(40) : BASE_SHA } });
    }
    if (url.includes("/contents/portfolio-content.json")) return Response.json({ encoding: "base64", content: Buffer.from(JSON.stringify(contentFixture)).toString("base64") });
    if (url.includes(`/git/commits/${BASE_SHA}`)) return Response.json({ tree: { sha: "base-tree" } });
    if (url.includes("/git/trees/base-tree?recursive=1")) return Response.json({ tree: existingTree });
    if (url.endsWith("/git/blobs")) return Response.json({ sha: `blob-${state.github.filter((call) => call.url.endsWith("/git/blobs")).length}` });
    if (url.endsWith("/git/trees")) return Response.json({ sha: "next-tree" });
    if (url.endsWith("/git/commits")) { state.commits += 1; return Response.json({ sha: "new-commit", html_url: "https://github.com/Ashim582001/AshimChandaulaPortfolio/commit/new-commit" }); }
    if (url.endsWith("/git/refs/heads/main") && init.method === "PATCH") { state.patched += 1; return Response.json({ object: { sha: "new-commit" } }); }
    return Response.json({ message: "unexpected mocked GitHub call" }, { status: 500 });
  };
  const ASSETS = { fetch: async () => Response.json(contentFixture) };
  const login = await worker.fetch(new Request(`${env.APP_ORIGIN}/auth/login`), { ...env, ASSETS });
  assert.equal(login.status, 302);
  const authorize = new URL(login.headers.get("location"));
  assert.equal(authorize.searchParams.get("allow_signup"), "false");
  const stateCookie = login.headers.get("set-cookie").split(";")[0];
  const callback = await worker.fetch(new Request(`${env.APP_ORIGIN}/auth/callback?code=test-code&state=${encodeURIComponent(authorize.searchParams.get("state"))}`, { headers: { cookie: stateCookie } }), { ...env, ASSETS });
  const location = callback.headers.get("location");
  const session = callback.headers.get("set-cookie").match(/__Host-portfolio-admin-session=([^;,]+)/)?.[1];
  if (userId !== 12345) return { worker, ASSETS, state, originalFetch, location, session: "" };
  assert.equal(location, "/admin");
  assert.ok(session);
  const cookie = `__Host-portfolio-admin-session=${session}`;
  const me = await worker.fetch(new Request(`${env.APP_ORIGIN}/api/admin/me`, { headers: { cookie } }), { ...env, ASSETS });
  assert.equal(me.status, 200);
  const { csrfToken } = await me.json();
  return { worker, ASSETS, state, originalFetch, cookie, csrfToken };
}

function requestPublish(fixture, content, files = []) {
  const form = new FormData();
  form.set("content", JSON.stringify(content));
  form.set("baseCommit", BASE_SHA);
  const manifest = [];
  files.forEach(({ key, target, bytes = png, type = "image/png", name = "upload.png" }) => {
    form.append(`file:${key}`, new Blob([bytes], { type }), name);
    manifest.push({ key, target });
  });
  form.set("uploads", JSON.stringify(manifest));
  return fixture.worker.fetch(new Request(`${env.APP_ORIGIN}/api/admin/publish`, { method: "POST", headers: { cookie: fixture.cookie, "x-csrf-token": fixture.csrfToken }, body: form }), { ...env, ASSETS: fixture.ASSETS });
}

test("OAuth rejects sign-up and restricts access by numeric GitHub ID", async (t) => {
  const fixture = await authenticatedWorker();
  t.after(() => { globalThis.fetch = fixture.originalFetch; });
  const denied = await authenticatedWorker({ userId: 999 });
  t.after(() => { globalThis.fetch = denied.originalFetch; });
  assert.match(denied.location, /unauthorized/);
  assert.equal(denied.session, "");
});


test("admin content is read from the current GitHub branch and exposes its revision", async (t) => {
  const fixture = await authenticatedWorker();
  t.after(() => { globalThis.fetch = fixture.originalFetch; });
  const response = await fixture.worker.fetch(new Request(`${env.APP_ORIGIN}/api/admin/content`, { headers: { cookie: fixture.cookie } }), { ...env, ASSETS: fixture.ASSETS });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-portfolio-source-commit"), BASE_SHA);
  assert.equal((await response.json()).schemaVersion, 2);
  assert.ok(fixture.state.github.some((call) => call.url.includes("/contents/portfolio-content.json?ref=")));
});

test("unauthenticated write and invalid file signatures are rejected", async (t) => {
  const fixture = await authenticatedWorker();
  t.after(() => { globalThis.fetch = fixture.originalFetch; });
  const denied = await fixture.worker.fetch(new Request(`${env.APP_ORIGIN}/api/admin/publish`, { method: "POST" }), { ...env, ASSETS: fixture.ASSETS });
  assert.equal(denied.status, 401);
  const csrfDenied = await fixture.worker.fetch(new Request(`${env.APP_ORIGIN}/api/admin/logout`, { method: "POST", headers: { cookie: fixture.cookie, "x-csrf-token": "incorrect", origin: env.APP_ORIGIN } }), { ...env, ASSETS: fixture.ASSETS });
  assert.equal(csrfDenied.status, 403);
  const content = structuredClone(contentFixture);
  const bad = await requestPublish(fixture, content, [{ key: "bad", target: "profile", bytes: Uint8Array.from([1,2,3]), type: "image/png" }]);
  assert.equal(bad.status, 422);
  assert.match((await bad.json()).error, /content does not match/);
  assert.equal(fixture.state.github.length, 0);
});

test("content and image publish in one Git commit with no token in response", async (t) => {
  const fixture = await authenticatedWorker();
  t.after(() => { globalThis.fetch = fixture.originalFetch; });
  const content = structuredClone(contentFixture);
  content.hero.subtitle = "Updated in admin test";
  const project = content.showcase.projects[0];
  const response = await requestPublish(fixture, content, [{ key: "cover", target: `project-cover:${project.id}` }]);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.content.hero.subtitle, "Updated in admin test");
  assert.match(result.content.showcase.projects[0].coverImage.path, /^assets\/uploads\/projects\//);
  assert.equal(result.commit.sha, "new-commit");
  assert.equal(result.commit.branch, "main");
  assert.equal(result.deployment.status, "submitted");
  assert.equal(fixture.state.commits, 1);
  assert.equal(fixture.state.patched, 1);
  assert.equal(fixture.state.tokenSeen, true);
  assert.equal(fixture.state.github.filter((call) => call.url.endsWith("/git/blobs")).length, 2);
  const treeCall = fixture.state.github.find((call) => call.url.endsWith("/git/trees") && call.method === "POST");
  assert.equal(treeCall.body.tree.length, 2);
  const fileBlob = fixture.state.github.find((call) => call.url.endsWith("/git/blobs") && call.body.content === Buffer.from(png).toString("base64"));
  assert.ok(fileBlob);
  assert.equal(JSON.stringify(result).includes(env.GITHUB_TOKEN), false);
});


test("profile, resume, and multiple gallery images map into managed folders", async (t) => {
  const fixture = await authenticatedWorker();
  t.after(() => { globalThis.fetch = fixture.originalFetch; });
  const content = structuredClone(contentFixture);
  const project = content.showcase.projects[0];
  project.galleryImages = [];
  const response = await requestPublish(fixture, content, [
    { key: "profile", target: "profile" },
    { key: "resume", target: "resume", bytes: pdf, type: "application/pdf", name: "ashim-resume.pdf" },
    { key: "gallery-one", target: `project-gallery:${project.id}` },
    { key: "gallery-two", target: `project-gallery:${project.id}`, bytes: Uint8Array.from([...png, 1]), name: "gallery-two.png" },
  ]);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.match(result.content.about.profileImage, /^assets\/uploads\/profile\//);
  assert.match(result.content.contact.resume.path, /^assets\/uploads\/resume\//);
  assert.equal(result.content.showcase.projects[0].galleryImages.length, 2);
  assert.ok(result.content.showcase.projects[0].galleryImages.every((image) => image.path.startsWith("assets/uploads/projects/")));
  assert.equal(new Set(result.content.showcase.projects[0].galleryImages.map((image) => image.id)).size, 2);
  assert.equal(fixture.state.commits, 1);
  assert.equal(fixture.state.patched, 1);
  const treeCall = fixture.state.github.find((call) => call.url.endsWith("/git/trees") && call.method === "POST");
  assert.equal(treeCall.body.tree.length, 5);
});

test("unused managed upload files are removed in the same content commit", async (t) => {
  const fixture = await authenticatedWorker({ existingTree: [{ path: "assets/uploads/old/unused.png", mode: "100644", type: "blob", sha: "old-blob" }] });
  t.after(() => { globalThis.fetch = fixture.originalFetch; });
  const response = await requestPublish(fixture, structuredClone(contentFixture));
  assert.equal(response.status, 200);
  const treeCall = fixture.state.github.find((call) => call.url.endsWith("/git/trees") && call.method === "POST");
  assert.ok(treeCall.body.tree.some((entry) => entry.path === "assets/uploads/old/unused.png" && entry.sha === null));
  assert.equal(fixture.state.commits, 1);
});


test("stale dashboard revision is rejected before creating Git objects", async (t) => {
  const fixture = await authenticatedWorker({ stale: true });
  t.after(() => { globalThis.fetch = fixture.originalFetch; });
  const response = await requestPublish(fixture, structuredClone(contentFixture));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /changed on GitHub since this dashboard loaded/);
  assert.equal(fixture.state.github.filter((call) => call.method === "POST").length, 0);
  assert.equal(fixture.state.patched, 0);
});

test("concurrent branch update is reported as a conflict without force-pushing", async (t) => {
  const fixture = await authenticatedWorker({ conflict: true });
  t.after(() => { globalThis.fetch = fixture.originalFetch; });
  const response = await requestPublish(fixture, structuredClone(contentFixture));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /branch changed/);
  assert.equal(fixture.state.patched, 0);
  assert.equal(fixture.state.commits, 1);
});
