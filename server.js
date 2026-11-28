/* Lapa X: oyun + API + Telegram botu tek sunucuda (bağımlılık yok) */
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const E = process.env;
const PORT = +E.PORT || 3000, BOT = E.BOT_TOKEN, CHANNEL = E.CHANNEL || "@lapata_coin", ADMIN_KEY = E.ADMIN_KEY;
const UP = (E.UPSTASH_URL || "").replace(/\/+$/, ""), UPT = E.UPSTASH_TOKEN;
const BASE = (E.WEBAPP_URL || E.RENDER_EXTERNAL_URL || "").replace(/\/+$/, "");
const HOOK = crypto.createHash("sha256").update("hook:" + BOT).digest("hex").slice(0, 40);
const sha = s => crypto.createHash("sha256").update(String(s)).digest();
const eq = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const DAYKEY = /^lapax:[cb]:\d{4}-\d{2}-\d{2}$/;
const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", json: "application/json", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", ico: "image/x-icon", css: "text/css", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", woff2: "font/woff2", woff: "font/woff" };
const BLOCK = /^(server\.js|package(-lock)?\.json|render\.yaml)$/i;

const tg = (m, b) => fetch("https://api.telegram.org/bot" + BOT + "/" + m, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b || {}) }).then(r => r.json());
async function redis(cmds, raw) {
  if (!UP || !UPT) throw new Error("no-db");
  const r = await fetch(UP + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + UPT, "Content-Type": "application/json" }, body: JSON.stringify(cmds) });
  if (!r.ok) throw new Error("db " + r.status);
  const j = await r.json();
  return raw ? j : j.map(x => x.result);
}
function tgUser(initData) {
  const p = new URLSearchParams(initData), hash = p.get("hash");
  if (!hash || !BOT) return null;
  p.delete("hash");
  const str = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => k + "=" + v).join("\n");
  const key = crypto.createHmac("sha256", "WebAppData").update(BOT).digest();
  const a = Buffer.from(crypto.createHmac("sha256", key).update(str).digest("hex")), b = Buffer.from(hash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (Date.now() / 1000 - Number(p.get("auth_date") || 0) > 86400) return null;
  try { return JSON.parse(p.get("user")); } catch (e) { return null; }
}
const body = req => new Promise(ok => { let d = ""; req.on("data", c => { d += c; if (d.length > 20000) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(d || "null")); } catch (e) { ok(null); } }); req.on("error", () => ok(null)); });
const send = (res, code, o) => { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(o)); };
const pairs = a => { if (!Array.isArray(a)) return a || {}; const o = {}; for (let i = 0; i < a.length; i += 2) o[a[i]] = a[i + 1]; return o; };

/* yönetici anahtarı: 15 dk içinde 10 yanlış denemede kilitlenir (IP tutulmaz) */
async function adminOk(k) {
  if (+((await redis([["GET", "lapax:pf"]]))[0] || 0) >= 10) return 429;
  if (ADMIN_KEY && k && eq(k, ADMIN_KEY)) return 200;
  await redis([["INCR", "lapax:pf"], ["EXPIRE", "lapax:pf", "900"]]);
  return 401;
}

async function onUpdate(u) {
  const m = u && u.message;
  if (!m || !m.text || !/^\/start/.test(m.text)) return;
  const arg = (m.text.split(" ")[1] || "").replace(/\W/g, "").slice(0, 40);
  const url = BASE + "/" + (arg ? "?ref=" + arg : "");
  await tg("sendMessage", { chat_id: m.chat.id, text: "🦍 Lapa X'e hoş geldin!\nDokun, LAPA topla, airdrop'a hazırlan 🚀", reply_markup: { inline_keyboard: [[{ text: "🎮 Oyna", web_app: { url } }], [{ text: "📢 Kanal", url: "https://t.me/" + CHANNEL.replace("@", "") }]] } }).catch(() => {});
}

function serve(p, req, res) {
  const f = p === "/" ? "index.html" : p.slice(1), ext = (f.split(".").pop() || "").toLowerCase();
  if (!/^[\w.-]+$/.test(f) || BLOCK.test(f) || !TYPES[ext]) { res.writeHead(404); return res.end("404"); }
  fs.readFile(path.join(__dirname, f), (e, d) => {
    if (e) { res.writeHead(404); return res.end("404"); }
    const h = { "Content-Type": TYPES[ext], "Cache-Control": ext === "html" ? "no-cache" : "public, max-age=3600" };
    if (f === "tonconnect-manifest.json") h["Access-Control-Allow-Origin"] = "*";
    res.writeHead(200, h); res.end(req.method === "HEAD" ? undefined : d);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname), post = req.method === "POST";
    if (p === "/health") { res.writeHead(200); return res.end("ok"); }
    if (post && p === "/tg") {
      if (!eq(req.headers["x-telegram-bot-api-secret-token"] || "", HOOK)) { res.writeHead(401); return res.end(); }
      const upd = await body(req); res.writeHead(200); res.end();
      return onUpdate(upd);
    }
    if (post && p === "/api/verify") {
      const b = (await body(req)) || {}, u = tgUser(String(b.initData || ""));
      if (!u) return send(res, 401, { ok: false });
      const r = await tg("getChatMember", { chat_id: CHANNEL, user_id: u.id }).catch(() => null);
      if (!r || !r.ok) return send(res, 200, { ok: false });
      const s = r.result.status;
      return send(res, 200, { ok: true, member: ["creator", "administrator", "member"].includes(s) || (s === "restricted" && !!r.result.is_member) });
    }
    if (post && p === "/api/track") {
      const b = (await body(req)) || {};
      if (b.action === "track") {
        const u = tgUser(String(b.initData || ""));
        if (!u || !u.id) return send(res, 401, { error: "auth" });
        const id = String(u.id), key = "lapax:p:" + id, now = Date.now();
        const name = [u.first_name, u.last_name].filter(Boolean).join(" ").slice(0, 64);
        const cmds = [
          ["HSET", key, "id", id, "name", name, "user", String(u.username || "").slice(0, 40), "last", String(now), "lvl", String(Math.max(1, +b.lvl || 1)), "bal", String(Math.max(0, Math.floor(+b.bal || 0)))],
          ["HSETNX", key, "first", String(now)],
          ["HINCRBY", key, b.ev === "open" ? "opens" : "plays", "1"],
          ["ZADD", "lapax:seen", String(now), id]
        ];
        if (/^[A-Z]{2}$/.test(b.cc || "")) cmds.push(["HSET", key, "cc", b.cc]);
        await redis(cmds);
        return send(res, 200, { ok: true });
      }
      if (b.action === "list") {
        const a = await adminOk(b.pin);
        if (a !== 200) return send(res, a, { error: "pin" });
        const [ids, total] = await redis([["ZREVRANGE", "lapax:seen", "0", "199"], ["ZCARD", "lapax:seen"]]);
        const rows = ids.length ? await redis(ids.map(i => ["HGETALL", "lapax:p:" + i])) : [];
        const players = {};
        rows.forEach(r => { const o = pairs(r); if (o.id) { ["first", "last", "lvl", "bal", "opens", "plays"].forEach(k => (o[k] = +o[k] || 0)); players[o.id] = o; } });
        return send(res, 200, { players, total });
      }
      return send(res, 400, { error: "action" });
    }
    if (req.method === "GET" && p.startsWith("/api/up/mget/")) {
      const k = p.slice(13).split("/");
      if (k.length > 4 || !k.every(x => DAYKEY.test(x))) return send(res, 400, { error: "keys" });
      return send(res, 200, { result: (await redis([["MGET", ...k]]))[0] });
    }
    if (post && p === "/api/up/pipeline") {
      const a = await adminOk((req.headers.authorization || "").replace(/^Bearer /, ""));
      if (a !== 200) return send(res, a, { error: "key" });
      const c = await body(req);
      if (!Array.isArray(c) || c.length > 4 || !c.every(x => Array.isArray(x) && x.length === 5 && x[0] === "SET" && DAYKEY.test(x[1]) && x[3] === "EX" && String(x[2]).length <= 400)) return send(res, 400, { error: "cmds" });
      return send(res, 200, await redis(c, true));
    }
    if (req.method === "GET" || req.method === "HEAD") return serve(p, req, res);
    res.writeHead(404); res.end();
  } catch (e) { if (!res.headersSent) send(res, 500, { error: "server" }); }
});

server.listen(PORT, async () => {
  console.log("Lapa X sunucu hazır :" + PORT);
  if (BOT && BASE) {
    try {
      const w = await tg("setWebhook", { url: BASE + "/tg", secret_token: HOOK, allowed_updates: ["message"] });
      await tg("setChatMenuButton", { menu_button: { type: "web_app", text: "🎮 Oyna", web_app: { url: BASE + "/" } } });
      console.log("bot webhook:", w.ok ? "açık" : JSON.stringify(w));
    } catch (e) { console.error("bot kurulumu başarısız:", e.message); }
  } else console.warn("BOT_TOKEN ya da adres yok: bot kapalı");
  if (BASE) setInterval(() => fetch(BASE + "/health").catch(() => {}), 10 * 60 * 1000);
});
