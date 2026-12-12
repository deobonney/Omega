"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const { HandleChat, HandleTitle, HandleStatus, SendJson, LoadConfig } = require("./Lib/Groq.js");

const PublicDir = path.join(__dirname, "Public");
const Port = Number(process.env.PORT) || 3000;
const Host = process.env.HOST || "0.0.0.0";

const Mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8"
};

const Compressible = new Set([".html", ".js", ".css", ".json", ".webmanifest", ".svg", ".txt"]);

const fileCache = new Map();

function ServeFile(req, res, filePath, options = {}) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return NotFound(req, res);
    const ext = path.extname(filePath).toLowerCase();
    const type = Mime[ext] || "application/octet-stream";
    const etag = `"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
    const headers = {
      "Content-Type": type,
      ETag: etag,
      "Cache-Control": options.cache || (ext === ".html" || options.noCache ? "no-cache" : "public, max-age=3600"),
      "X-Content-Type-Options": "nosniff"
    };
    if (ext === ".html") {
      headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
      headers["Permissions-Policy"] = "camera=(self), microphone=()";
      headers["Referrer-Policy"] = "no-referrer";
    }
    if (options.headers) Object.assign(headers, options.headers);
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    const gzip = Compressible.has(ext) && /\bgzip\b/.test(req.headers["accept-encoding"] || "");
    const cacheKey = filePath + etag;
    const send = buffer => {
      if (gzip) headers["Content-Encoding"] = "gzip";
      headers["Vary"] = "Accept-Encoding";
      headers["Content-Length"] = buffer.length;
      res.writeHead(200, headers);
      res.end(req.method === "HEAD" ? undefined : buffer);
    };
    if (gzip && fileCache.has(cacheKey)) return send(fileCache.get(cacheKey));
    fs.readFile(filePath, (readErr, data) => {
      if (readErr) return NotFound(req, res);
      if (!gzip) return send(data);
      const zipped = zlib.gzipSync(data, { level: 9 });
      fileCache.set(cacheKey, zipped);
      send(zipped);
    });
  });
}

function NotFound(req, res) {
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  res.end("Not found");
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch {
    return NotFound(req, res);
  }

  if (pathname.startsWith("/api/")) {
    try {
      if (pathname === "/api/status" && req.method === "GET") return await HandleStatus(req, res);
      if (pathname === "/api/chat" && req.method === "POST") return await HandleChat(req, res);
      if (pathname === "/api/title" && req.method === "POST") return await HandleTitle(req, res);
      return SendJson(res, 404, { error: "Unknown endpoint." });
    } catch (err) {
      if (!res.headersSent) return SendJson(res, 500, { error: "Unexpected server error." });
      return res.end();
    }
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    return res.end();
  }

  if (pathname === "/" || pathname === "/index.html") return ServeFile(req, res, path.join(PublicDir, "Index.html"));
  if (pathname === "/Worker.js") return ServeFile(req, res, path.join(PublicDir, "Worker.js"), { noCache: true, headers: { "Service-Worker-Allowed": "/" } });

  const target = path.normalize(path.join(PublicDir, pathname));
  if (!target.startsWith(PublicDir + path.sep) || pathname.split("/").some(part => part.startsWith("."))) return NotFound(req, res);
  ServeFile(req, res, target);
});

server.listen(Port, Host, () => {
  const { error } = LoadConfig();
  console.log(`Beyond is running on http://localhost:${Port}`);
  if (error) console.log(error);
});
