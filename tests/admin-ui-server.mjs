import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.argv.includes("--test-mode")) throw new Error("This loopback-only fake API server requires --test-mode and must not be used as a production server.");
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const port = Number(process.env.ADMIN_UI_TEST_PORT || 8788);
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".pdf": "application/pdf" };
const json = (res, status, value) => { res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(value)); };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (url.pathname === "/portfolio-content.json" && process.env.ADMIN_UI_TEST_FAIL_JSON === "1") { res.writeHead(503, { "cache-control": "no-store" }); return res.end("unavailable"); }
    if (url.pathname === "/api/admin/me" && req.method === "GET") return json(res, 200, { user: { login: "Ashim582001" }, csrfToken: "ui-test-csrf", expiresAt: 9999999999 });
    if (url.pathname === "/api/admin/content" && req.method === "GET") { res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-portfolio-source-commit": "a".repeat(40) }); return res.end(await readFile(resolve(root, "portfolio-content.json"), "utf8")); }
    if (url.pathname === "/api/admin/logout" && req.method === "POST") return json(res, 200, { ok: true });
    if (url.pathname === "/api/admin/publish" && req.method === "POST") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const form = await new Request(`http://127.0.0.1:${port}${url.pathname}`, { method: "POST", headers: req.headers, body }).formData();
      const content = JSON.parse(form.get("content"));
      if (!/^[a-f0-9]{40,64}$/i.test(String(form.get("baseCommit") || ""))) return json(res, 409, { error: "missing base revision" });
      const uploads = JSON.parse(form.get("uploads"));
      return json(res, 200, { ok: true, content, commit: { sha: "ui-test-commit-1234567", branch: "main", url: "https://example.test/commit/ui-test" }, deployment: { status: "submitted", message: `Test mode accepted ${uploads.length} selected upload(s).` } });
    }
    let path = url.pathname === "/" ? "/index.html" : url.pathname === "/admin" || url.pathname === "/admin/" ? "/admin/index.html" : decodeURIComponent(url.pathname);
    const full = resolve(root, `.${path}`);
    if (full !== root && !full.startsWith(root + sep)) return json(res, 403, { error: "forbidden" });
    const allowed = new Set(["/index.html", "/style.css", "/script.js", "/portfolio-content.json", "/admin/index.html", "/admin/admin.js", "/admin/admin.css"]);
    if (!allowed.has(path) && !path.startsWith("/assets/")) return json(res, 404, { error: "not found" });
    const info = await stat(full);
    if (!info.isFile()) return json(res, 404, { error: "not found" });
    res.writeHead(200, { "content-type": mime[extname(full)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(await readFile(full));
  } catch {
    json(res, 404, { error: "not found" });
  }
});
server.listen(port, "127.0.0.1", () => console.log(`Admin UI TEST MODE at http://127.0.0.1:${port}/admin`));
