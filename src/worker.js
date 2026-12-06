// Cloudflare Worker: トークプロフィールメーカー(サイト本体 + API を1つのWorkerで配信)
// public/index.html は静的ファイルとして配信され、/api/* だけこのコードが処理します。
//   POST /api/image     プロンプトから画像を生成(Workers AI / FLUX.1 schnell)
//   POST /api/request   カテゴリー追加リクエストを保存(KVが必要)
//   GET  /api/requests  保存済みリクエストの一覧(管理者のみ)
//
// 設定は wrangler.jsonc(Bindings・vars)と、ダッシュボードの Secrets で行います。
//   Secrets: TURNSTILE_SECRET(ロボット認証のシークレットキー) / ADMIN_TOKEN(一覧を見る合言葉)
//   KV(REQUESTS)がないときは、リクエスト保存と生成回数の上限が働きません。READMEの手順で必ずつなぐこと。

const MODEL = "@cf/black-forest-labs/flux-1-schnell";
const MAX = { category: 40, options: 400, note: 400, prompt: 1500 };
const BAD = /nsfw|nude|naked|nudity|porn|explicit|hentai|erotic|lewd|topless|fetish|loli|shota|ヌード|裸|エロ|全裸|性的|ロリ|ショタ|乳首|局部/i;

async function verifyTurnstile(token, ip, env) {
  // シークレット未設定なら検証を省略(セットアップ中だけの想定。公開前に必ず設定する)
  if (!env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  const fd = new FormData();
  fd.append("secret", env.TURNSTILE_SECRET);
  fd.append("response", token);
  if (ip) fd.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: fd });
  const j = await r.json().catch(() => ({}));
  return !!j.success;
}

async function bump(env, key, ttl) {
  if (!env.REQUESTS) return 0;
  const n = Number((await env.REQUESTS.get(key)) || 0) + 1;
  await env.REQUESTS.put(key, String(n), { expirationTtl: ttl });
  return n;
}

async function handle(req, env) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api(?=\/|$)/, "");
    const origin = req.headers.get("Origin") || "";
    const ip = req.headers.get("CF-Connecting-IP") || "";
    const allowed = (env.ALLOWED_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean);
    const originOk = allowed.length === 0 || allowed.includes(origin);

    const cors = {
      "Access-Control-Allow-Origin": originOk && origin ? origin : allowed[0] || "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      Vary: "Origin",
    };
    const json = (obj, status = 200) =>
      new Response(JSON.stringify(obj), {
        status,
        headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
      });
    const clean = (v, n) => String(v ?? "").trim().slice(0, n);

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    // ---------- 画像生成 ----------
    if (path === "/image" && req.method === "POST") {
      if (!originOk) return json({ ok: false, error: "forbidden" }, 403);
      let body;
      try { body = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }

      const prompt = clean(body.prompt, MAX.prompt);
      if (!prompt) return json({ ok: false, error: "prompt required" }, 400);
      if (BAD.test(prompt)) return json({ ok: false, error: "blocked" }, 400);
      if (!(await verifyTurnstile(body.token, ip, env))) return json({ ok: false, error: "captcha" }, 403);

      // 無料枠を守るための上限(全体 / 1人)
      const day = new Date().toISOString().slice(0, 10);
      const hour = new Date().toISOString().slice(0, 13);
      const dailyLimit = Number(env.DAILY_LIMIT || 100);
      const ipLimit = Number(env.IP_HOURLY_LIMIT || 10);
      if (env.REQUESTS && Number((await env.REQUESTS.get(`cnt:${day}`)) || 0) >= dailyLimit) return json({ ok: false, error: "daily_limit" }, 429);
      if (env.REQUESTS && Number((await env.REQUESTS.get(`ip:${ip}:${hour}`)) || 0) >= ipLimit) return json({ ok: false, error: "ip_limit" }, 429);

      try {
        const res = await env.AI.run(MODEL, { prompt, steps: 4 });
        const image = res && (res.image || (res.result && res.result.image));
        if (!image) return json({ ok: false, error: "no image" }, 502);
        await bump(env, `cnt:${day}`, 60 * 60 * 26);
        await bump(env, `ip:${ip}:${hour}`, 60 * 60 * 2);
        return json({ ok: true, image, mime: "image/jpeg" });
      } catch (e) {
        // 無料枠を使い切った場合などもここに来る
        return json({ ok: false, error: "generate failed" }, 429);
      }
    }

    // ---------- カテゴリー追加リクエスト ----------
    if (path === "/request" && req.method === "POST") {
      if (!originOk) return json({ ok: false, error: "forbidden" }, 403);
      let body;
      try { body = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
      if (!(await verifyTurnstile(body.token, ip, env))) return json({ ok: false, error: "captcha" }, 403);
      if (!env.REQUESTS) return json({ ok: false, error: "storage not configured" }, 503);

      const item = {
        category: clean(body.category, MAX.category),
        options: clean(body.options, MAX.options),
        note: clean(body.note, MAX.note),
        at: new Date().toISOString(),
      };
      if (!item.category) return json({ ok: false, error: "category required" }, 400);

      // 新しい順に並ぶキー
      const key = `req:${String(9999999999999 - Date.now()).padStart(13, "0")}:${crypto.randomUUID().slice(0, 8)}`;
      await env.REQUESTS.put(key, JSON.stringify(item), { expirationTtl: 60 * 60 * 24 * 365 });
      return json({ ok: true });
    }

    // ---------- 一覧(管理者用) ----------
    if (path === "/requests" && req.method === "GET") {
      const auth = req.headers.get("Authorization") || "";
      if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) return json({ ok: false, error: "unauthorized" }, 401);
      if (!env.REQUESTS) return json({ ok: false, error: "storage not configured" }, 503);
      const list = await env.REQUESTS.list({ prefix: "req:", limit: 100 });
      const items = await Promise.all(list.keys.map(async (k) => JSON.parse((await env.REQUESTS.get(k.name)) || "null")));
      return json({ ok: true, items: items.filter(Boolean) });
    }

    return json({ ok: false, error: "not found" }, 404);
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/api" || path.startsWith("/api/")) return handle(request, env);
    // それ以外は静的ファイル(public/)を返す
    return env.ASSETS.fetch(request);
  },
};
