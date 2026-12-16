const UPSTREAM = "https://ais-pre-nxobqmbiivd4korc4caqkn-258385500815.asia-southeast1.run.app";
const AUTH_COOKIE = "__SECURE-aistudio_auth_token=one_token_to_rule_them_all";
const UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36";

function corsHeaders(extra) {
  return Object.assign({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Range",
    "Cache-Control": "no-store"
  }, extra || {});
}

function jsonRes(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: corsHeaders({ "Content-Type": "application/json; charset=utf-8" })
  });
}

function unwrapUrl(raw) {
  if (!raw || typeof raw !== "string") return "";
  let cur = raw.trim();
  for (let i = 0; i < 3; i++) {
    if (cur.startsWith("/")) cur = UPSTREAM + cur;
    try {
      const u = new URL(cur);
      if (u.pathname.includes("/api/proxy/")) {
        const inner = u.searchParams.get("url");
        if (inner) { cur = inner.trim(); continue; }
      }
    } catch (_) {}
    break;
  }
  return cur;
}

function pickUrl(obj) {
  if (!obj || typeof obj !== "object") return "";
  for (const k of ["url", "streamUrl", "playUrl", "hlsUrl", "mp4Url", "videoUrl", "downloadUrl", "src", "link"]) {
    if (typeof obj[k] === "string" && obj[k].trim()) return unwrapUrl(obj[k]);
  }
  for (const k of ["sources", "qualities", "streams", "links"]) {
    if (Array.isArray(obj[k])) {
      for (const item of obj[k]) {
        const u = pickUrl(item);
        if (u) return u;
      }
    }
  }
  return "";
}

async function fetchSigned(batchId, kind, id, forceRefresh) {
  const ep = kind === "p" ? "note" : "play";
  const queries = forceRefresh
    ? [`?batchId=${encodeURIComponent(batchId)}&refresh=1`, `?batchId=${encodeURIComponent(batchId)}`]
    : [`?batchId=${encodeURIComponent(batchId)}`, `?batchId=${encodeURIComponent(batchId)}&refresh=1`];

  let lastErr = "upstream unavailable";
  for (const q of queries) {
    const target = `${UPSTREAM}/api/proxy/${ep}/${encodeURIComponent(id)}${q}`;
    try {
      const r = await fetch(target, {
        method: "GET",
        headers: {
          "User-Agent": UA,
          "Accept": "application/json, text/plain, */*",
          "Cookie": AUTH_COOKIE,
          "Referer": `${UPSTREAM}/%F0%9F%94%82`
        },
        redirect: "follow"
      });
      if (r.ok) {
        const data = await r.json();
        const url = pickUrl(data);
        if (url && (url.startsWith("http://") || url.startsWith("https://"))) {
          return { ok: true, url, external: Boolean(data && data.external) };
        }
        lastErr = "empty url";
      } else {
        lastErr = "HTTP " + r.status;
      }
    } catch (e) {
      lastErr = String(e && e.message ? e.message : e);
    }
  }
  return { ok: false, url: "", error: lastErr };
}

async function proxyImage(imgUrl) {
  const attempts = [
    {
      url: `${UPSTREAM}/api/proxy/image?url=${encodeURIComponent(imgUrl)}`,
      headers: { "User-Agent": UA, "Cookie": AUTH_COOKIE, "Referer": `${UPSTREAM}/%F0%9F%94%82` }
    },
    {
      url: imgUrl,
      headers: { "User-Agent": UA, "Referer": "https://stream.codextrms.in/" }
    }
  ];
  for (const a of attempts) {
    try {
      const r = await fetch(a.url, { headers: a.headers, redirect: "follow" });
      const ct = (r.headers.get("content-type") || "").toLowerCase();
      if (r.ok && ct.startsWith("image/")) {
        return new Response(r.body, {
          status: 200,
          headers: {
            "Content-Type": ct,
            "Cache-Control": "public, max-age=604800",
            "Access-Control-Allow-Origin": "*"
          }
        });
      }
    } catch (_) {}
  }
  return Response.redirect("https://cdn.phototourl.com/member/2026-09-25-ade7794f-b531-4bab-ad0d-42fcf268714b.jpg", 302);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    const action = url.pathname.slice(5).split("/")[0] || "";

    if (action === "health") return jsonRes({ ok: true, brand: "VEER FREE BATCH" });

    if (action === "img") {
      const p = (url.searchParams.get("p") || "").replace(/^\/+/, "");
      const raw = url.searchParams.get("url") || "";
      const imgUrl = p ? `https://stream.codextrms.in/image/${p}` : raw;
      if (!imgUrl.startsWith("http")) return Response.redirect("https://cdn.phototourl.com/member/2026-09-25-ade7794f-b531-4bab-ad0d-42fcf268714b.jpg", 302);
      return proxyImage(imgUrl);
    }

    if (action === "resolve") {
      const batchId = url.searchParams.get("batchId") || "";
      const kind = url.searchParams.get("kind") || "v";
      const id = url.searchParams.get("id") || "";
      const force = url.searchParams.get("force") === "1";
      if (!batchId || !id) return jsonRes({ ok: false, error: "Missing params" }, 400);
      const res = await fetchSigned(batchId, kind, id, force);
      return jsonRes(res, res.ok ? 200 : 502);
    }

    if (action === "dl") {
      const batchId = url.searchParams.get("batchId") || "";
      const kind = url.searchParams.get("kind") || "v";
      const id = url.searchParams.get("id") || "";
      const title = (url.searchParams.get("title") || "veer_file").replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 70);
      if (!batchId || !id) return jsonRes({ ok: false, error: "Missing params" }, 400);
      const res = await fetchSigned(batchId, kind, id, false);
      if (!res.ok || !res.url) return jsonRes({ ok: false, error: res.error || "Resolve failed" }, 502);

      if (kind === "v" || res.external) return Response.redirect(res.url, 302);
      try {
        const up = await fetch(res.url, { headers: { "User-Agent": UA } });
        if (!up.ok) return Response.redirect(res.url, 302);
        const h = new Headers();
        h.set("Content-Type", up.headers.get("content-type") || "application/pdf");
        h.set("Content-Disposition", `attachment; filename="${title}.pdf"`);
        h.set("Cache-Control", "no-store");
        return new Response(up.body, { status: 200, headers: h });
      } catch (_) {
        return Response.redirect(res.url, 302);
      }
    }

    return jsonRes({ ok: false, error: "Unknown route" }, 404);
  }
};
