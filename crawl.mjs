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

// ---- 各子源独立爬取，失败返回 null ----

async function crawlAppStore(country, feed) {
  try {
    const j = await getJson(
      `https://itunes.apple.com/${country}/rss/${feed}/limit=200/genre=6014/json`
    );
    return (j?.feed?.entry || []).map((e, i) => {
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
  } catch {
    return null;
  }
}

async function crawlSteam() {
  try {
    const j = await getJson(
      "https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/"
    );
    return (j?.response?.ranks || []).slice(0, 50).map((r) => ({
      rank: r.rank,
      name: NAME_MAP[r.appid] || `App ${r.appid}`,
      peak: r.peak_in_game,
      url: `https://store.steampowered.com/app/${r.appid}/`,
    }));
  } catch {
    return null;
  }
}

async function crawlHN() {
  try {
    const j = await getJson(
      "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30"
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
    return await Promise.all(
      items.map(async (it) => {
        try { it.titleZh = await translate(it.title); } catch { it.titleZh = ""; }
        return it;
      })
    );
  } catch {
    return null;
  }
}

async function crawlGithub() {
  try {
    const resp = await fetch("https://github.com/trending?since=daily", {
      headers: { ...UA, Accept: "text/html" },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const html = await resp.text();
    const articles = html.match(/<article class="Box-row">[\s\S]*?<\/article>/g) || [];
    return articles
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
  } catch {
    return null;
  }
}

async function crawlFinance() {
  try {
    const j = await getJson(
      "https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=50&req_trace=1"
    );
    return (j?.data?.fastNewsList || []).map((it, i) => ({
      rank: i + 1,
      title: it.title || "",
      summary: (it.summary || "").slice(0, 120),
      time: (it.showTime || "").slice(11, 16),
      url: it.code ? `https://finance.eastmoney.com/a/${it.code}.html` : "",
    })).filter((x) => x.title);
  } catch {
    return null;
  }
}

async function crawlZhihu() {
  try {
    const j = await getJson("https://api.zhihu.com/topstory/hot-lists/total?limit=50");
    return (j?.data || [])
      .map((it, i) => {
        const t = it.target || {};
        return {
          rank: i + 1,
          title: t.title || "",
          heat: it.detail_text || "",
          url: (t.url || "")
            .replace("api.zhihu.com", "www.zhihu.com")
            .replace("/questions/", "/question/"),
        };
      })
      .filter((x) => x.title);
  } catch {
    return null;
  }
}

async function crawlDouyin() {
  try {
    const j = await getJson(
      "https://www.douyin.com/aweme/v1/web/hot/search/list/?device_platform=webapp&aid=6383",
      { Referer: "https://www.douyin.com/" }
    );
    return (j?.data?.word_list || [])
      .map((it) => ({
        rank: it.position || 0,
        title: it.word || "",
        heat: it.hot_value ?? null,
        url: `https://www.douyin.com/search/${encodeURIComponent(it.word || "")}`,
      }))
      .filter((x) => x.title);
  } catch {
    return null;
  }
}

async function crawlBili() {
  try {
    const j = await getJson("https://api.bilibili.com/x/web-interface/popular?ps=50&pn=1");
    return (j?.data?.list || []).map((it, i) => ({
      rank: i + 1,
      title: it.title,
      owner: it.owner?.name || "",
      heat: it.stat?.view || 0,
      url: it.bvid
        ? `https://www.bilibili.com/video/${it.bvid}`
        : `https://www.bilibili.com/video/av${it.aid}`,
    }));
  } catch {
    return null;
  }
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// 新鲜数据优先，失败回退上一份
function fallback(fresh, prevVal, name, failures) {
  if (fresh && fresh.length) return fresh;
  if (fresh === null) failures.push(name);
  return prevVal && prevVal.length ? prevVal : [];
}

async function run() {
  let prev = { game: { appstore: {} }, tech: {}, finance: [], life: {} };
  try {
    prev = JSON.parse(await fs.readFile(path.join(DATA, "latest.json"), "utf8"));
  } catch {}

  const [cnFree, cnGross, usFree, steam, hn, github, finance, zhihu, douyin, bili] = await Promise.all([
    crawlAppStore("cn", "topfreeapplications"),
    crawlAppStore("cn", "topgrossingapplications"),
    crawlAppStore("us", "topfreeapplications"),
    crawlSteam(),
    crawlHN(),
    crawlGithub(),
    crawlFinance(),
    crawlZhihu(),
    crawlDouyin(),
    crawlBili(),
  ]);

  const failures = [];
  const out = {
    updatedAt: new Date().toISOString(),
    sources: {
      cn_free: cnFree ? "ok" : "stale",
      cn_grossing: cnGross ? "ok" : "stale",
      us_free: usFree ? "ok" : "stale",
      steam: steam ? "ok" : "stale",
      hackernews: hn ? "ok" : "stale",
      github: github ? "ok" : "stale",
      finance: finance ? "ok" : "stale",
      zhihu: zhihu ? "ok" : "stale",
      douyin: douyin ? "ok" : "stale",
      bili: bili ? "ok" : "stale",
    },
    game: {
      appstore: {
        cn_free: fallback(cnFree, prev.game?.appstore?.cn_free, "cn_free", failures),
        cn_grossing: fallback(cnGross, prev.game?.appstore?.cn_grossing, "cn_grossing", failures),
        us_free: fallback(usFree, prev.game?.appstore?.us_free, "us_free", failures),
      },
      steam: fallback(steam, prev.game?.steam, "steam", failures),
    },
    tech: {
      hackernews: fallback(hn, prev.tech?.hackernews, "hackernews", failures),
      github: fallback(github, prev.tech?.github, "github", failures),
    },
    finance: fallback(finance, prev.finance, "finance", failures),
    life: {
      zhihu: fallback(zhihu, prev.life?.zhihu, "zhihu", failures),
      douyin: fallback(douyin, prev.life?.douyin, "douyin", failures),
      bili: fallback(bili, prev.life?.bili, "bili", failures),
    },
  };

  await fs.mkdir(DATA, { recursive: true });
  if (process.env.NO_HISTORY !== "1") {
    await fs.mkdir(HISTORY, { recursive: true });
    await fs.writeFile(path.join(HISTORY, `${stamp()}.json`), JSON.stringify(out, null, 2));
  }
  await fs.writeFile(path.join(DATA, "latest.json"), JSON.stringify(out, null, 2));
  return { out, failures };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const { out, failures } = await run();
  console.log(
    `[crawl] AppStore ${out.game.appstore.cn_free.length}/${out.game.appstore.cn_grossing.length}/${out.game.appstore.us_free.length} | Steam ${out.game.steam.length} | HN ${out.tech.hackernews.length} | GitHub ${out.tech.github.length} | 财经 ${out.finance.length} | 知乎 ${out.life.zhihu.length} | 抖音 ${out.life.douyin.length} | B站 ${out.life.bili.length}`
  );
  if (failures.length) console.log("[crawl] 以下源失败，已用上一份数据:", failures.join(", "));
}

export { run };
