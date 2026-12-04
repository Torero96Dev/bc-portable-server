import type { IncomingMessage, ServerResponse } from "node:http";
import * as path from "@std/path";
import { contentType } from "@std/media-types";
import type { ServerConfig } from "../config.ts";

export function isPathInside(resolved: string, allowedRoot: string): boolean {
  const rel = path.relative(allowedRoot, resolved);
  return (
    rel === "" ||
    (rel !== ".." &&
      !rel.startsWith(".." + path.SEPARATOR) &&
      !rel.startsWith("../") &&
      !path.isAbsolute(rel))
  );
}

export function getLoadedModCount(customScriptsRoot: string): number {
  try {
    const entries = Array.from(Deno.readDirSync(customScriptsRoot));
    return entries.filter((e) => e.isFile && e.name.toLowerCase().endsWith(".js")).length;
  } catch {
    return 0;
  }
}

export function createHttpHandler(config: ServerConfig) {
  const clientRoot = path.resolve(config.clientPath);
  const customScriptsRoot = path.resolve(config.customScriptsPath);

  return function handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    const rawUrl = req.url || "/";
    let pathname = "/";
    try {
      pathname = new URL(rawUrl, "http://localhost").pathname;
    } catch {
      pathname = rawUrl.split("?")[0];
    }

    // 1. Root redirect: / -> /BondageClub/
    if (pathname === "" || pathname === "/") {
      res.writeHead(302, { Location: "/BondageClub/" });
      res.end();
      return;
    }

    // 2. Trailing slash redirect: /BondageClub -> /BondageClub/
    if (pathname === "/BondageClub") {
      res.writeHead(301, { Location: "/BondageClub/" });
      res.end();
      return;
    }

    // 3. Upstream Toast & Crafting icon alias: /Icons/* -> /BondageClub/Icons/*
    if (pathname.startsWith("/Icons/")) {
      const relPath = pathname.substring("/Icons/".length);
      serveStaticFile(req, res, path.join(clientRoot, "Icons", relPath), clientRoot);
      return;
    }

    // 4. Custom scripts: /custom-scripts/*
    if (pathname.startsWith("/custom-scripts/")) {
      const relPath = pathname.substring("/custom-scripts/".length);
      serveStaticFile(req, res, path.join(customScriptsRoot, relPath), customScriptsRoot);
      return;
    }

    // 5. Game files: /BondageClub/*
    if (pathname.startsWith("/BondageClub/")) {
      let relPath = pathname.substring("/BondageClub/".length);
      if (relPath === "" || relPath === "/") {
        relPath = "index.html";
      }

      if (relPath === "index.html") {
        serveInjectedIndexHtml(req, res, path.join(clientRoot, "index.html"), clientRoot, customScriptsRoot);
        return;
      }

      serveStaticFile(req, res, path.join(clientRoot, relPath), clientRoot);
      return;
    }

    // 404 for unknown endpoints
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("404 Not Found");
  };
}

function serveStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  allowedRoot: string
): void {
  // Decode and guard against path traversal attacks
  let resolved: string;
  try {
    const decoded = decodeURIComponent(filePath);
    resolved = path.resolve(decoded);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("Bad Request");
    return;
  }

  if (!isPathInside(resolved, allowedRoot)) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("403 Forbidden");
    return;
  }

  let stat: Deno.FileInfo;
  try {
    stat = Deno.statSync(resolved);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("404 Not Found");
    return;
  }

  if (stat.isDirectory) {
    const indexPath = path.join(resolved, "index.html");
    try {
      stat = Deno.statSync(indexPath);
      resolved = indexPath;
    } catch {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("403 Forbidden");
      return;
    }
  }

  // Generate fast ETag & Last-Modified headers
  const mtimeMs = stat.mtime?.getTime() || 0;
  const etag = `W/"${stat.size}-${mtimeMs}"`;
  const lastModified = stat.mtime ? stat.mtime.toUTCString() : new Date().toUTCString();

  const ifNoneMatch = req.headers["if-none-match"];
  const ifModifiedSince = req.headers["if-modified-since"];

  if (
    (ifNoneMatch && ifNoneMatch === etag) ||
    (!ifNoneMatch && ifModifiedSince && new Date(ifModifiedSince).getTime() >= mtimeMs)
  ) {
    res.writeHead(304, {
      "ETag": etag,
      "Last-Modified": lastModified,
      "Cache-Control": "public, max-age=60",
    });
    res.end();
    return;
  }

  const mime = contentType(path.extname(resolved)) || "application/octet-stream";

  try {
    const fileBytes = Deno.readFileSync(resolved);
    res.writeHead(200, {
      "Content-Type": mime,
      "Content-Length": fileBytes.byteLength,
      "ETag": etag,
      "Last-Modified": lastModified,
      "Cache-Control": "public, max-age=60",
    });
    res.end(fileBytes);
  } catch (_err) {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("500 Internal Server Error");
  }
}

function serveInjectedIndexHtml(
  _req: IncomingMessage,
  res: ServerResponse,
  indexPath: string,
  clientRoot: string,
  customScriptsRoot: string
): void {
  const resolved = path.resolve(indexPath);
  if (!isPathInside(resolved, clientRoot)) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("403 Forbidden");
    return;
  }

  let html: string;
  try {
    html = Deno.readTextFileSync(resolved);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("404 index.html Not Found");
    return;
  }

  // Scan custom-scripts directory for *.js files
  const scriptTags: string[] = [];
  try {
    const entries = Array.from(Deno.readDirSync(customScriptsRoot));
    const jsFiles = entries
      .filter((e) => e.isFile && e.name.toLowerCase().endsWith(".js"))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));

    for (const file of jsFiles) {
      scriptTags.push(
        `<script src="/custom-scripts/${encodeURIComponent(file)}"></script>`
      );
    }
  } catch {
    // If custom-scripts folder is missing, ignore
  }

  // Build the in-flight injection block
  const injection = `
<!-- BC-Server In-Flight Injection -->
<script>
  (function() {
    var getLocalServer = function() { return window.location.origin + "/"; };
    window.CommonGetServer = getLocalServer;

    var applyOverride = function() {
      if (window.bcModSdk && typeof window.bcModSdk.registerMod === "function") {
        try {
          var mod = window.bcModSdk.registerMod(
            { name: "BCServerLocal", fullName: "BC Portable Server", version: "1.0.0" },
            { allowReplace: true }
          );
          mod.hookFunction("CommonGetServer", 100, function() { return getLocalServer(); });
        } catch (_) {}
      }
      window.CommonGetServer = getLocalServer;
    };

    applyOverride();
    window.addEventListener("DOMContentLoaded", applyOverride);
  })();
</script>
${scriptTags.join("\n")}
</body>`;

  const patchedHtml = html.replace(/<\/body>/i, () => injection);
  const encoder = new TextEncoder();
  const bytes = encoder.encode(patchedHtml);

  // Use no-cache on index.html so newly dropped mods load immediately on refresh
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": bytes.byteLength,
    "Cache-Control": "no-cache",
  });
  res.end(bytes);
}

