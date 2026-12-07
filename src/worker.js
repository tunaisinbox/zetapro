// Cloudflare Worker: トークプロフィールメーカー
//   サイト本体(public/)と API(/api/*)を、1つのWorkerで配信します。
//
//   すべてのアクセスは、まずここで次の順に確認されます。
//     1. 日本国内からか(ALLOWED_COUNTRIES) / VPN・サーバー系ネットワークでないか(BLOCK_ORG_REGEX)
//        → ダメなら FOREIGN_URL(案内ページ)へ移動
//     2. 最初の認証画面(Turnstile)を通ったか(Cookie)
//        → まだなら認証画面だけを返す
//     3. 通れば、サイトまたは API を返す
//
//   POST /api/verify    認証画面から呼ばれ、通過Cookieを発行
//   POST /api/image     プロンプトから画像を生成(Workers AI / FLUX.1 schnell)
//   POST /api/request   カテゴリー追加リクエストを保存(KVが必要)
//   GET  /api/requests  リクエスト一覧(管理者のみ)
//   POST /api/requests/delete  リクエストを1件消す(管理者のみ)
//
//   Secrets : TURNSTILE_SECRET, ADMIN_TOKEN, SESSION_SECRET(省略時は TURNSTILE_SECRET を使う)
//   vars    : wrangler.jsonc を参照

import { gateHtml } from "./gate.js";

const MODEL = "@cf/black-forest-labs/flux-1-schnell";
const MAX = { category: 40, options: 400, note: 400, prompt: 1500 };
const BAD = /nsfw|nude|naked|nudity|porn|explicit|hentai|erotic|lewd|topless|fetish|loli|shota|ヌード|裸|エロ|全裸|性的|ロリ|ショタ|乳首|局部/i;
const DEFAULT_FOREIGN_URL = "https://syosai.nekobox.jp/gaikoku";
const COOKIE = "tpm_pass";
const enc = new TextEncoder();

// ---------- 小さな道具 ----------
function jsonRes(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}
function safeEq(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const sessionSecret = (env) => env.SESSION_SECRET || env.TURNSTILE_SECRET || "";
const gateEnabled = (env) => !!env.TURNSTILE_SECRET;

async function makePass(env) {
  const hours = Number(env.SESSION_HOURS || 12);
  const exp = Date.now() + hours * 3600 * 1000;
  const sig = await hmacHex(sessionSecret(env), "pass:" + exp);
  return { value: exp + "." + sig, maxAge: Math.floor(hours * 3600) };
}
async function hasPass(env, cookieHeader) {
  const m = (cookieHeader || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=([^;]+)"));
  if (!m) return false;
  const [exp, sig] = m[1].split(".");
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  return safeEq(sig, await hmacHex(sessionSecret(env), "pass:" + exp));
}

async function verifyTurnstile(token, ip, env) {
  if (!token) return false;
  const fd = new FormData();
  fd.append("secret", env.TURNSTILE_SECRET);
  fd.append("response", token);
  if (ip) fd.append("remoteip", ip);
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: fd });
    const j = await r.json();
    return !!j.success;
  } catch {
    return false;
  }
}

async function bump(env, key, ttl) {
  if (!env.REQUESTS) return 0;
  const n = Number((await env.REQUESTS.get(key)) || 0) + 1;
  await env.REQUESTS.put(key, String(n), { expirationTtl: ttl });
  return n;
}

// ---------- 地域・VPN ----------
function regionOk(request, env) {
  if (env.SKIP_GEO === "1") return true; // 手元の確認用。公開時は設定しない
  const allowed = (env.ALLOWED_COUNTRIES || "JP").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const country = String((request.cf && request.cf.country) || "").toUpperCase();
  return allowed.includes(country);
}
function networkBlocked(request, env) {
  if (!env.BLOCK_ORG_REGEX) return false;
  const org = String((request.cf && request.cf.asOrganization) || "");
  try {
    return new RegExp(env.BLOCK_ORG_REGEX, "i").test(org);
  } catch {
    return false;
  }
}

// ---------- 管理者の確認(総当たり対策つき) ----------
async function adminCheck(req, env, ip) {
  if (!env.ADMIN_TOKEN) return 401;
  const key = "adm:" + ip + ":" + new Date().toISOString().slice(0, 13);
  if (env.REQUESTS && Number((await env.REQUESTS.get(key)) || 0) >= 10) return 429;
  if (!safeEq(req.headers.get("Authorization") || "", "Bearer " + env.ADMIN_TOKEN)) {
    await bump(env, key, 7200);
    return 401;
  }
  if (!env.REQUESTS) return 503;
  return 200;
}

// ---------- API ----------
async function handle(req, env, path) {
  const ip = req.headers.get("CF-Connecting-IP") || "";
  const clean = (v, n) => String(v ?? "").trim().slice(0, n);
  const readJson = async () => {
    try { return await req.json(); } catch { return null; }
  };

  // 画像生成
  if (path === "/image" && req.method === "POST") {
    const body = await readJson();
    if (!body) return jsonRes({ ok: false, error: "bad json" }, 400);
    const prompt = clean(body.prompt, MAX.prompt);
    if (!prompt) return jsonRes({ ok: false, error: "prompt required" }, 400);
    if (BAD.test(prompt)) return jsonRes({ ok: false, error: "blocked" }, 400);

    const day = new Date().toISOString().slice(0, 10);
    const hour = new Date().toISOString().slice(0, 13);
    const dailyLimit = Number(env.DAILY_LIMIT || 100);
    const ipLimit = Number(env.IP_HOURLY_LIMIT || 10);
    if (env.REQUESTS && Number((await env.REQUESTS.get("cnt:" + day)) || 0) >= dailyLimit) return jsonRes({ ok: false, error: "daily_limit" }, 429);
    if (env.REQUESTS && Number((await env.REQUESTS.get("ip:" + ip + ":" + hour)) || 0) >= ipLimit) return jsonRes({ ok: false, error: "ip_limit" }, 429);

    try {
      const res = await env.AI.run(MODEL, { prompt, steps: 4 });
      const image = res && (res.image || (res.result && res.result.image));
      if (!image) return jsonRes({ ok: false, error: "no image" }, 502);
      await bump(env, "cnt:" + day, 60 * 60 * 26);
      await bump(env, "ip:" + ip + ":" + hour, 60 * 60 * 2);
      return jsonRes({ ok: true, image, mime: "image/jpeg" });
    } catch {
      return jsonRes({ ok: false, error: "generate failed" }, 429); // 無料枠切れなどもここ
    }
  }

  // リクエストの受付
  if (path === "/request" && req.method === "POST") {
    const body = await readJson();
    if (!body) return jsonRes({ ok: false, error: "bad json" }, 400);
    if (!env.REQUESTS) return jsonRes({ ok: false, error: "storage not configured" }, 503);
    const item = {
      category: clean(body.category, MAX.category),
      options: clean(body.options, MAX.options),
      note: clean(body.note, MAX.note),
      at: new Date().toISOString(),
    };
    if (!item.category) return jsonRes({ ok: false, error: "category required" }, 400);
    const hour = new Date().toISOString().slice(0, 13);
    if ((await bump(env, "rq:" + ip + ":" + hour, 7200)) > 10) return jsonRes({ ok: false, error: "rate" }, 429);
    const key = "req:" + String(9999999999999 - Date.now()).padStart(13, "0") + ":" + crypto.randomUUID().slice(0, 8);
    await env.REQUESTS.put(key, JSON.stringify(item), { expirationTtl: 60 * 60 * 24 * 365 });
    return jsonRes({ ok: true });
  }

  // 管理者: 一覧
  if (path === "/requests" && req.method === "GET") {
    const st = await adminCheck(req, env, ip);
    if (st !== 200) return jsonRes({ ok: false, error: st === 503 ? "storage not configured" : st === 429 ? "too many" : "unauthorized" }, st);
    const list = await env.REQUESTS.list({ prefix: "req:", limit: 200 });
    const items = await Promise.all(
      list.keys.map(async (k) => {
        const v = JSON.parse((await env.REQUESTS.get(k.name)) || "null");
        return v && { key: k.name, ...v };
      })
    );
    return jsonRes({ ok: true, items: items.filter(Boolean), more: !list.list_complete });
  }

  // 管理者: 1件削除
  if (path === "/requests/delete" && req.method === "POST") {
    const st = await adminCheck(req, env, ip);
    if (st !== 200) return jsonRes({ ok: false, error: st === 503 ? "storage not configured" : st === 429 ? "too many" : "unauthorized" }, st);
    const body = await readJson();
    const key = body && String(body.key || "");
    if (!key.startsWith("req:")) return jsonRes({ ok: false, error: "bad key" }, 400);
    await env.REQUESTS.delete(key);
    return jsonRes({ ok: true });
  }

  return jsonRes({ ok: false, error: "not found" }, 404);
}

// ---------- 入口 ----------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const isApi = path === "/api" || path.startsWith("/api/");

    // 1. 地域・VPN
    if (!regionOk(request, env) || networkBlocked(request, env)) {
      if (isApi) return jsonRes({ ok: false, error: "region" }, 403);
      return Response.redirect(env.FOREIGN_URL || DEFAULT_FOREIGN_URL, 302);
    }

    // 2. 最初のロボット認証
    if (gateEnabled(env)) {
      if (path === "/api/verify" && request.method === "POST") {
        let body = null;
        try { body = await request.json(); } catch {}
        const ip = request.headers.get("CF-Connecting-IP") || "";
        if (!body || !(await verifyTurnstile(body.token, ip, env))) return jsonRes({ ok: false, error: "captcha" }, 403);
        const pass = await makePass(env);
        return jsonRes({ ok: true }, 200, {
          "Set-Cookie": COOKIE + "=" + pass.value + "; Max-Age=" + pass.maxAge + "; Path=/; Secure; HttpOnly; SameSite=Lax",
        });
      }
      if (!(await hasPass(env, request.headers.get("Cookie")))) {
        if (isApi) return jsonRes({ ok: false, error: "gate" }, 401);
        if (request.method !== "GET" && request.method !== "HEAD") return new Response("forbidden", { status: 403 });
        return new Response(gateHtml(env.TURNSTILE_SITEKEY), {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
        });
      }
    }

    // 3. 通過
    if (isApi) return handle(request, env, path.replace(/^\/api/, ""));
    return env.ASSETS.fetch(request);
  },
};
