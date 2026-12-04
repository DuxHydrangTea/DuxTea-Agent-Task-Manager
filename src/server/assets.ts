import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { EMBEDDED_ASSETS } from "./embedded-assets.generated";

const MIME_MAP: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

function cacheControlFor(assetPath: string): string {
  return assetPath.startsWith("/assets/")
    ? "public, max-age=31536000, immutable"
    : "no-cache";
}

function normalizeAssetPath(rawPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  const clean = path.posix.normalize(decoded.startsWith("/") ? decoded : `/${decoded}`);
  if (clean.split("/").includes("..")) {
    return null;
  }
  return clean === "/" ? "/index.html" : clean;
}

function buildAssetResponse(body: Uint8Array, mime: string, key: string): Response {
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Length": String(body.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": cacheControlFor(key),
    },
  });
}

function readDiskAsset(assetPath: string): Response | null {
  const distDir = path.resolve(process.cwd(), "dist");
  const abs = path.resolve(distDir, assetPath.slice(1));
  const rel = path.relative(distDir, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return null;
  }
  if (!existsSync(abs)) {
    return null;
  }
  try {
    if (!statSync(abs).isFile()) return null;
    const ext = path.extname(abs).toLowerCase();
    const mime = MIME_MAP[ext] ?? "application/octet-stream";
    return buildAssetResponse(readFileSync(abs), mime, assetPath);
  } catch {
    return null;
  }
}

export function serveStaticAsset(pathname: string): Response | null {
  if (pathname.startsWith("/api/") || pathname === "/mcp" || pathname.startsWith("/mcp/")) {
    return null;
  }

  const key = normalizeAssetPath(pathname);
  if (!key) {
    return null;
  }

  const hasEmbedded = Object.keys(EMBEDDED_ASSETS).length > 0;
  if (hasEmbedded) {
    const exact = EMBEDDED_ASSETS[key];
    if (exact) {
      return buildAssetResponse(Buffer.from(exact.b64, "base64"), exact.mime, key);
    }
    if (!path.posix.extname(key)) {
      const spa = EMBEDDED_ASSETS["/index.html"];
      if (spa) {
        return buildAssetResponse(Buffer.from(spa.b64, "base64"), spa.mime, "/index.html");
      }
    }
    return null;
  }

  const exactDisk = readDiskAsset(key);
  if (exactDisk) {
    return exactDisk;
  }
  if (!path.posix.extname(key)) {
    return readDiskAsset("/index.html");
  }
  return null;
}
