// Щоденний збір статистики з офіційного Meta Graph API.
// Дописує новий запис у data/stats.json (старі записи не змінює),
// оновлює останні цифри постів у data/posts.json і додає знімок у data/post_snapshots.json.
// Токен береться ТІЛЬКИ зі змінних середовища (GitHub Secrets).
import { readFile, writeFile } from "node:fs/promises";

const V = process.env.META_GRAPH_VERSION || "v24.0";
const SYS_TOKEN = process.env.META_SYSTEM_TOKEN || "";
const PAGE_ID = process.env.META_PAGE_ID || "";
const FORCE = process.env.FORCE === "true";
const G = `https://graph.facebook.com/${V}`;

const kyiv = (d = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false
  }).formatToParts(d).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
};
const now = kyiv();
const TODAY = now.date;

if (!FORCE && now.hour < 9) {
  console.log(`Київ: ${now.hour}:00 — ще не 9:00, пропускаю (запуск за UTC-розкладом).`);
  process.exit(0);
}

const readJSON = async (p) => JSON.parse(await readFile(p, "utf8"));
const writeJSON = (p, o) => writeFile(p, JSON.stringify(o, null, 2) + "\n", "utf8");

const errors = [];
async function api(path, params = {}, token) {
  const u = new URL(`${G}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("access_token", token);
  const r = await fetch(u);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const msg = j.error ? `${j.error.message} (код ${j.error.code})` : `HTTP ${r.status}`;
    throw new Error(msg);
  }
  return j;
}
async function tryApi(label, path, params, token) {
  try { return await api(path, params, token); }
  catch (e) { errors.push(`${label}: ${e.message.replace(/access_token=[^&\s]+/g, "access_token=***")}`); return null; }
}
// перша метрика зі списку, яку API віддав
async function insight(label, objId, names, token, extra = {}) {
  for (const m of names) {
    try {
      const j = await api(`${objId}/insights`, { metric: m, ...extra }, token);
      const row = (j.data || [])[0];
      if (!row) continue;
      const vals = row.values || [];
      const v = row.total_value ? row.total_value.value : (vals.length ? vals[vals.length - 1].value : null);
      if (v != null) return { metric: m, value: v };
    } catch (e) { /* пробуємо наступну назву метрики */ }
  }
  errors.push(`${label}: жодна з метрик (${names.join(", ")}) недоступна`);
  return null;
}
const num = (v) => (typeof v === "number" ? v : (v && typeof v === "object" ? null : null));

const stats = await readJSON("data/stats.json");
const postsFile = await readJSON("data/posts.json");
let snapshots = [];
try { snapshots = await readJSON("data/post_snapshots.json"); } catch { snapshots = []; }

if (!SYS_TOKEN || !PAGE_ID) {
  stats.errors = [
    !SYS_TOKEN ? "Немає секрету META_SYSTEM_TOKEN у GitHub Secrets." : null,
    !PAGE_ID ? "Немає змінної META_PAGE_ID у GitHub (Settings → Secrets and variables → Actions → Variables)." : null
  ].filter(Boolean);
  await writeJSON("data/stats.json", stats);
  console.log(stats.errors.join("\n"));
  process.exit(0);
}

// 1) токен сторінки (з системного токена)
let pageToken = SYS_TOKEN;
const page = await tryApi("Сторінка Facebook", PAGE_ID, { fields: "name,followers_count,fan_count,access_token" }, SYS_TOKEN);
if (page && page.access_token) pageToken = page.access_token;

const fb = stats.networks.facebook;
const fbEntry = { date: TODAY, source: "Meta Graph API" };
if (page) fbEntry.followers = page.followers_count ?? page.fan_count ?? null;

// денні метрики сторінки за вчора (назви метрик Meta змінює, тому пробуємо кілька)
const metricsDay = {};
for (const [key, names] of Object.entries({
  page_views: ["page_media_view", "page_impressions"],
  page_viewers: ["page_total_media_view_unique", "page_impressions_unique"],
  page_engagements: ["page_post_engagements"]
})) {
  const r = await insight(`Сторінка: ${key}`, PAGE_ID, names, pageToken, { period: "day", date_preset: "yesterday" });
  if (r) metricsDay[key] = r.value;
}
if (Object.keys(metricsDay).length) fbEntry.day = metricsDay;

// 2) пости Facebook
const apiPosts = [];
const fbPosts = await tryApi("Пости Facebook", `${PAGE_ID}/posts`, {
  fields: "id,created_time,message,permalink_url,status_type,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)",
  limit: "30"
}, pageToken);
for (const p of (fbPosts?.data || [])) {
  const views = await insight(`Пост ${p.id}: перегляди`, p.id, ["post_media_view", "post_impressions"], pageToken, { period: "lifetime" });
  const viewers = await insight(`Пост ${p.id}: глядачі`, p.id, ["post_total_media_view_unique", "post_impressions_unique"], pageToken, { period: "lifetime" });
  const clicks = await insight(`Пост ${p.id}: кліки`, p.id, ["post_clicks_by_type"], pageToken, { period: "lifetime" });
  apiPosts.push({
    id: p.id, network: "facebook", published: p.created_time,
    title: (p.message || "").split("\n")[0].slice(0, 110) || "Пост без тексту",
    format: ({ added_photos: "Фото", added_video: "Відео", mobile_status_update: "Текст", shared_story: "Посилання", created_event: "Подія" })[p.status_type] || "Пост", url: p.permalink_url, url_exact: true,
    views: views ? num(views.value) : null,
    viewers: viewers ? num(viewers.value) : null,
    reactions: p.reactions?.summary?.total_count ?? null,
    comments: p.comments?.summary?.total_count ?? null,
    shares: p.shares?.count ?? 0,
    saves: null,
    link_clicks: clicks && typeof clicks.value === "object" ? (clicks.value["link clicks"] ?? 0) : null,
    measured: TODAY, source: "Meta Graph API"
  });
}

// 3) Instagram (якщо професійний акаунт прив'язаний до сторінки)
const ig = stats.networks.instagram;
const igLink = await tryApi("Instagram", PAGE_ID, { fields: "instagram_business_account{id,username,followers_count,media_count}" }, pageToken);
const igAcc = igLink?.instagram_business_account;
let igEntry = null;
if (igAcc) {
  igEntry = { date: TODAY, followers: igAcc.followers_count ?? null, media_count: igAcc.media_count ?? null, source: "Meta Graph API" };
  ig.url = `https://www.instagram.com/${igAcc.username}/`;
  const media = await tryApi("Пости Instagram", `${igAcc.id}/media`, {
    fields: "id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count", limit: "30"
  }, pageToken);
  for (const m of (media?.data || [])) {
    const get = async (names) => { const r = await insight(`Instagram ${m.id}`, m.id, names, pageToken); return r ? num(r.value) : null; };
    apiPosts.push({
      id: m.id, network: "instagram", published: m.timestamp,
      title: (m.caption || "").split("\n")[0].slice(0, 110) || "Пост без підпису",
      format: m.media_product_type === "REELS" ? "Reels" : ({ CAROUSEL_ALBUM: "Карусель", IMAGE: "Фото", VIDEO: "Відео" })[m.media_type] || m.media_type,
      url: m.permalink, url_exact: true,
      views: await get(["views"]), viewers: await get(["reach"]),
      reactions: m.like_count ?? null, comments: m.comments_count ?? null,
      shares: await get(["shares"]), saves: await get(["saved"]), link_clicks: null,
      measured: TODAY, source: "Meta Graph API"
    });
  }
} else {
  errors.push("Instagram: до сторінки не прив'язаний професійний акаунт або токен не має дозволів instagram_basic, instagram_manage_insights.");
}

// 4) історія — тільки дописуємо, старі записи не змінюємо
const appendOnce = (net, entry) => {
  if (!entry) return false;
  if (net.history.some(h => h.date === entry.date)) { console.log(`${net.label}: запис за ${entry.date} уже є — не перезаписую.`); return false; }
  net.history.push(entry); return true;
};
if (page) { appendOnce(fb, fbEntry); fb.status = "api"; fb.needs = ""; }
if (igEntry) { appendOnce(ig, igEntry); ig.status = "api"; ig.needs = ""; }

// 5) пости: оновлюємо останні цифри; ручні записи замінюємо API-записом того ж поста (±10 хв)
const posts = postsFile.posts;
for (const ap of apiPosts) {
  let i = posts.findIndex(p => p.id === ap.id);
  if (i < 0) i = posts.findIndex(p => !p.id && p.network === ap.network && Math.abs(new Date(p.published) - new Date(ap.published)) <= 10 * 60 * 1000);
  if (i >= 0) {
    const old = posts[i];
    posts[i] = { ...old, ...Object.fromEntries(Object.entries(ap).filter(([, v]) => v !== null)), title: old.id ? ap.title : old.title, format: old.id ? ap.format : old.format };
  } else posts.push(ap);
  if (!snapshots.some(s => s.date === TODAY && s.id === ap.id)) {
    snapshots.push({ date: TODAY, id: ap.id, network: ap.network, views: ap.views, viewers: ap.viewers, reactions: ap.reactions, comments: ap.comments, shares: ap.shares, saves: ap.saves, link_clicks: ap.link_clicks });
  }
}
if (apiPosts.length) { postsFile.updated = TODAY; postsFile.note = "Цифри щодня з Meta Graph API. Збереження постів Facebook API не віддає."; }

stats.updated = TODAY;
stats.errors = [...new Set(errors.map(e => e.replace(/^(Пост|Instagram) \d+(_\d+)?/, "$1 (кілька)")))];
await writeJSON("data/stats.json", stats);
await writeJSON("data/posts.json", postsFile);
await writeJSON("data/post_snapshots.json", snapshots);
console.log(`Готово: ${TODAY}. Постів з API: ${apiPosts.length}. Помилок: ${errors.length}.`);
errors.forEach(e => console.log(" - " + e));
