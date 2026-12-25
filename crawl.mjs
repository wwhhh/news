import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(__dirname, "data");
const HISTORY = path.join(DATA, "history");

const UA = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
};
const TIMEOUT = 15000;

const NAME_MAP = {
  730: "CS2",
  570: "Dota 2",
  578080: "绝地求生 PUBG",
  431960: "Wallpaper Engine 壁纸引擎",
  2694490: "流放之路2",
  4262460: "ROB RUN",
  1422450: "Deadlock",
  1172470: "Apex 英雄",
  2868840: "杀戮尖塔2",
  236390: "战争雷霆",
  359550: "彩虹六号：围攻",
  2767030: "漫威争锋",
  381210: "黎明杀机",
  322170: "几何冲刺",
  413150: "星露谷物语",
  230410: "星际战甲",
  252490: "腐蚀 Rust",
  105600: "泰拉瑞亚",
  550: "求生之路2",
  440: "军团要塞2",
  1174180: "荒野大镖客2",
  1091500: "赛博朋克2077",
  250900: "流放之路",
  227300: "欧洲卡车模拟2",
  438100: "VRChat",
  284160: "BeamNG.drive",
  322330: "饥荒联机版",
  271590: "侠盗猎车手5",
  1623730: "幻兽帕鲁",
  108600: "僵尸毁灭工程",
};

async function getJson(url, headers = {}) {
  const resp = await fetch(url, {
    headers: { ...UA, ...headers },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

async function translate(text) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=" +
    encodeURIComponent(text);
  const j = await getJson(url);
  return (j?.[0] || []).map((p) => p?.[0] || "").join("") || text;
}

// ---- 游戏：App Store 排行榜 ----
async function appstoreList(country, feed, label) {
  const url = `https://itunes.apple.com/${country}/rss/${feed}/limit=20/genre=6014/json`;
  const j = await getJson(url);
  const list = (j?.feed?.entry || []).map((e, i) => {
    const id = e.id?.attributes?.["im:id"];
    const amount = e["im:price"]?.attributes?.amount;
    return {
      rank: i + 1,
      name: e["im:name"]?.label || "",
      developer: e["im:artist"]?.label || "",
      category: e.category?.attributes?.label || "",
      price: amount === "0.00" || amount === "0" ? "免费" : `¥${amount}`,
      icon: e["im:image"]?.[0]?.label || "",
      url: id ? `https://apps.apple.com/${country}/app/id${id}` : "",
    };
  });
  return { [label]: list };
}

async function crawlGame() {
  const out = { appstore: {}, steam: [] };
  const errors = [];
  try {
    const [cnFree, cnGross, usFree] = await Promise.allSettled([
      appstoreList("cn", "topfreeapplications", "cn_free"),
      appstoreList("cn", "topgrossingapplications", "cn_grossing"),
      appstoreList("us", "topfreeapplications", "us_free"),
    ]);
    for (const r of [cnFree, cnGross, usFree]) {
      if (r.status === "fulfilled") Object.assign(out.appstore, r.value);
      else errors.push(r.reason?.message || "appstore error");
    }
  } catch (e) {
    errors.push(String(e.message || e));
  }
  // Steam 在线
  try {
    const j = await getJson(
      "https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/"
    );
    out.steam = (j?.response?.ranks || []).slice(0, 20).map((r) => ({
      rank: r.rank,
      name: NAME_MAP[r.appid] || `App ${r.appid}`,
      peak: r.peak_in_game,
      url: `https://store.steampowered.com/app/${r.appid}/`,
    }));
  } catch (e) {
    errors.push("steam: " + (e.message || e));
  }
  return { list: out, ok: errors.length === 0, err: errors.join("; ") };
}

// ---- 科技：Hacker News + GitHub ----
async function crawlTech() {
  const out = { hackernews: [], github: [] };
  const errors = [];
  try {
    const j = await getJson(
      "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=20"
    );
    const items = (j?.hits || [])
      .map((h, i) => ({
        rank: i + 1,
        title: h.title || h.story_title || "",
        points: h.points ?? 0,
        comments: h.num_comments ?? 0,
        url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      }))
      .filter((x) => x.title);
    out.hackernews = await Promise.all(
      items.map(async (it) => {
        try { it.titleZh = await translate(it.title); } catch { it.titleZh = ""; }
        return it;
      })
    );
  } catch (e) {
    errors.push("hn: " + (e.message || e));
  }
  try {
    const resp = await fetch("https://github.com/trending?since=daily", {
      headers: { ...UA, Accept: "text/html" },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const html = await resp.text();
    const articles = html.match(/<article class="Box-row">[\s\S]*?<\/article>/g) || [];
    out.github = articles
      .map((a) => {
        const repo = a.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="\/([^"]+)"[^>]*>/)?.[1];
        const desc = (a.match(/<p[ >][^>]*>([\s\S]*?)<\/p>/) || [])[1]
          ?.replace(/<[^>]+>/g, "").trim() || "";
        const lang = a.match(/itemprop="programmingLanguage"[^>]*>([^<]+)</)?.[1];
        const stars = a.match(/href="\/[^"]+\/stargazers"[^>]*>[\s\S]*?<\/svg>\s*([\d,]+)/)?.[1];
        const today = a.match(/([\d,]+)\s*stars?\s+today/)?.[1];
        return {
          repo, desc: desc.replace(/&amp;/g, "&"), lang: lang?.trim() || "",
          stars: stars || null, today: today || null,
          url: repo ? `https://github.com/${repo}` : "",
        };
      })
      .filter((x) => x.repo);
  } catch (e) {
    errors.push("github: " + (e.message || e));
  }
  return { list: out, ok: errors.length === 0, err: errors.join("; ") };
}

// ---- 财经：东方财富快讯 ----
async function crawlFinance() {
  try {
    const j = await getJson(
      "https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=30&req_trace=1"
    );
    const list = (j?.data?.fastNewsList || []).map((it, i) => ({
      rank: i + 1,
      title: it.title || "",
      summary: (it.summary || "").slice(0, 120),
      time: (it.showTime || "").slice(11, 16),
      url: it.code ? `https://finance.eastmoney.com/a/${it.code}.html` : "",
    })).filter((x) => x.title);
    return { list, ok: true };
  } catch (e) {
    return { list: [], ok: false, err: String(e.message || e) };
  }
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function run() {
  const [game, tech, finance] = await Promise.all([
    crawlGame(),
    crawlTech(),
    crawlFinance(),
  ]);

  const out = {
    updatedAt: new Date().toISOString(),
    sources: {
      game: game.ok ? "ok" : "error: " + game.err,
      tech: tech.ok ? "ok" : "error: " + tech.err,
      finance: finance.ok ? "ok" : "error: " + finance.err,
    },
    game: game.list,
    tech: tech.list,
    finance: finance.list,
  };

  await fs.mkdir(DATA, { recursive: true });
  if (process.env.NO_HISTORY !== "1") {
    await fs.mkdir(HISTORY, { recursive: true });
    await fs.writeFile(path.join(HISTORY, `${stamp()}.json`), JSON.stringify(out, null, 2));
  }
  await fs.writeFile(path.join(DATA, "latest.json"), JSON.stringify(out, null, 2));
  return out;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const out = await run();
  const a = out.game.appstore;
  console.log(
    `[crawl] 游戏: AppStore ${Object.values(a).filter((x) => x.length).length}/3 榜 + Steam ${out.game.steam.length} | 科技: HN ${out.tech.hackernews.length} + GitHub ${out.tech.github.length} | 财经: 快讯 ${out.finance.length}`
  );
  if (Object.values(out.sources).some((s) => s.startsWith("error"))) {
    console.log("[crawl] 部分源失败:", JSON.stringify(out.sources, null, 2));
  }
}

export { run };
