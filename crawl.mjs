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
const REDDIT_UA = "trend-dashboard/1.0 (personal ranking aggregator)";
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

// ---- 知乎热榜 ----
async function crawlZhihu() {
  try {
    const j = await getJson(
      "https://api.zhihu.com/topstory/hot-lists/total?limit=50"
    );
    const list = (j?.data || []).map((it, i) => {
      const t = it.target || {};
      return {
        rank: i + 1,
        title: t.title || "",
        heat: it.detail_text || "",
        url: (t.url || "").replace("api.zhihu.com", "www.zhihu.com"),
      };
    }).filter((x) => x.title);
    return { list, ok: true };
  } catch (e) {
    return { list: [], ok: false, err: String(e.message || e) };
  }
}

// ---- 抖音热榜 ----
async function crawlDouyin() {
  try {
    const j = await getJson(
      "https://www.douyin.com/aweme/v1/web/hot/search/list/?device_platform=webapp&aid=6383",
      { Referer: "https://www.douyin.com/" }
    );
    const list = (j?.data?.word_list || []).map((it) => ({
      rank: it.position || 0,
      title: it.word || "",
      heat: it.hot_value ?? null,
      url: `https://www.douyin.com/search/${encodeURIComponent(it.word || "")}`,
    })).filter((x) => x.title);
    return { list, ok: true };
  } catch (e) {
    return { list: [], ok: false, err: String(e.message || e) };
  }
}

// ---- 海外新闻（Reddit 热门 + 快速上升） ----
async function crawlReddit() {
  try {
    const [hot, rising] = await Promise.all([
      getJson("https://www.reddit.com/r/popular/hot.json?limit=12", {
        "User-Agent": REDDIT_UA,
      }),
      getJson("https://www.reddit.com/r/all/rising.json?limit=12", {
        "User-Agent": REDDIT_UA,
      }),
    ]);
    const pick = (children, type) =>
      (children || []).map((c, i) => ({
        rank: i + 1,
        title: c.data?.title || "",
        sub: c.data?.subreddit || "",
        heat: c.data?.ups ?? c.data?.score ?? 0,
        rising: type === "rising",
        url: c.data?.permalink
          ? `https://www.reddit.com${c.data.permalink}`
          : "",
      })).filter((x) => x.title);
    const top = pick(hot?.data?.children, "top").slice(0, 10);
    const up = pick(rising?.data?.children, "rising").slice(0, 10);
    return { list: { top, rising: up }, ok: true };
  } catch (e) {
    return { list: { top: [], rising: [] }, ok: false, err: String(e.message || e) };
  }
}

// ---- B站热门 ----
async function crawlBili() {
  try {
    const j = await getJson(
      "https://api.bilibili.com/x/web-interface/popular?ps=40&pn=1"
    );
    const list = (j?.data?.list || []).map((it, i) => ({
      rank: i + 1,
      title: it.title,
      owner: it.owner?.name || "",
      heat: it.stat?.view || 0,
      url: it.bvid
        ? `https://www.bilibili.com/video/${it.bvid}`
        : `https://www.bilibili.com/video/av${it.aid}`,
    }));
    return { list, ok: true };
  } catch (e) {
    return { list: [], ok: false, err: String(e.message || e) };
  }
}

// ---- Steam 在线榜 ----
async function crawlSteam() {
  try {
    const j = await getJson(
      "https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/"
    );
    const list = (j?.response?.ranks || []).slice(0, 20).map((r) => ({
      rank: r.rank,
      title: NAME_MAP[r.appid] || `App ${r.appid}`,
      heat: r.peak_in_game,
      url: `https://store.steampowered.com/app/${r.appid}/`,
    }));
    return { list, ok: true };
  } catch (e) {
    return { list: [], ok: false, err: String(e.message || e) };
  }
}

// ---- YouTube 热门 ----
function* walk(obj) {
  if (Array.isArray(obj)) {
    for (const x of obj) yield* walk(x);
  } else if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      if (k === "videoRenderer" && v && v.videoId) yield v;
      else yield* walk(v);
    }
  }
}

async function crawlYoutube() {
  try {
    const resp = await fetch("https://www.youtube.com/feed/trending?gl=US&hl=en", {
      headers: { ...UA, "Accept-Language": "en-US,en;q=0.9", Cookie: "CONSENT=YES+" },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const html = await resp.text();
    const m = html.match(/var\s+ytInitialData\s*=\s*(\{.*?\});<\/script>/s);
    if (!m) throw new Error("no ytInitialData");
    const data = JSON.parse(m[1]);
    const list = [];
    for (const v of walk(data)) {
      list.push({
        rank: list.length + 1,
        title: v.title?.runs?.[0]?.text || "",
        owner: v.ownerText?.runs?.[0]?.text || "",
        heat: v.viewCountText?.simpleText || "",
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
      });
    }
    return { list, ok: true };
  } catch (e) {
    return { list: [], ok: false, err: String(e.message || e) };
  }
}

// ---- GitHub 热门项目 ----
const decodeEntities = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

async function crawlGithub() {
  try {
    const resp = await fetch("https://github.com/trending?since=daily", {
      headers: { ...UA, Accept: "text/html" },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const html = await resp.text();
    const articles = html.match(/<article class="Box-row">[\s\S]*?<\/article>/g) || [];
    const list = articles
      .map((a) => {
        const repo = a.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="\/([^"]+)"[^>]*>/)?.[1];
        const desc = decodeEntities(
          (a.match(/<p[ >][^>]*>([\s\S]*?)<\/p>/) || [])[1]?.replace(/<[^>]+>/g, "").trim() || ""
        );
        const lang = a.match(/itemprop="programmingLanguage"[^>]*>([^<]+)</)?.[1];
        const stars = a.match(/href="\/[^"]+\/stargazers"[^>]*>[\s\S]*?<\/svg>\s*([\d,]+)/)?.[1];
        const today = a.match(/([\d,]+)\s*stars?\s+today/)?.[1];
        return {
          repo, desc, lang: lang?.trim() || "",
          heat: stars || null, growth: today || null,
          url: repo ? `https://github.com/${repo}` : "",
        };
      })
      .filter((x) => x.repo);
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
  const [zhihu, douyin, reddit, bili, steam, youtube, github] = await Promise.all([
    crawlZhihu(),
    crawlDouyin(),
    crawlReddit(),
    crawlBili(),
    crawlSteam(),
    crawlYoutube(),
    crawlGithub(),
  ]);

  const out = {
    updatedAt: new Date().toISOString(),
    sources: {
      zhihu: zhihu.ok ? "ok" : "error: " + zhihu.err,
      douyin: douyin.ok ? "ok" : "error: " + douyin.err,
      reddit: reddit.ok ? "ok" : "error: " + reddit.err,
      bili: bili.ok ? "ok" : "error: " + bili.err,
      steam: steam.ok ? "ok" : "error: " + steam.err,
      youtube: youtube.ok ? "ok" : "error: " + youtube.err,
      github: github.ok ? "ok" : "error: " + github.err,
    },
    zhihu: zhihu.list,
    douyin: douyin.list,
    overseas: reddit.list,
    bili: bili.list,
    steam: steam.list,
    youtube: youtube.list,
    github: github.list,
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
  console.log(
    `[crawl] 知乎 ${out.zhihu.length} | 抖音 ${out.douyin.length} | 海外 ${out.overseas.top.length}+${out.overseas.rising.length} | B站 ${out.bili.length} | Steam ${out.steam.length} | YouTube ${out.youtube.length} | GitHub ${out.github.length}`
  );
  if (Object.values(out.sources).some((s) => s.startsWith("error"))) {
    console.log("[crawl] 部分源失败:", JSON.stringify(out.sources, null, 2));
  }
}

export { run };
