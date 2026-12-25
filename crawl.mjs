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

// 热门游戏 appid -> 中文名（覆盖当前头部常驻游戏；未知的显示 App <id>）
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

// ---- 百度热搜（新闻） ----
async function crawlBaidu() {
  try {
    const j = await getJson(
      "https://top.baidu.com/api/board?platform=wise&tab=realtime"
    );
    const groups = j?.data?.cards?.[0]?.content || [];
    const items = groups[0]?.content || [];
    const list = items
      .filter((it) => it.word)
      .map((it, i) => ({
        rank: it.index ?? (it.isTop ? 0 : i + 1),
        title: it.word,
        url: it.url || `https://www.baidu.com/s?wd=${encodeURIComponent(it.word)}`,
        heat: it.hotTag ?? null,
        isTop: !!it.isTop,
      }));
    return { news: list, ok: true };
  } catch (e) {
    return { news: [], ok: false, err: String(e.message || e) };
  }
}

// ---- B站热门（内容/资源） ----
async function crawlBili() {
  try {
    const j = await getJson(
      "https://api.bilibili.com/x/web-interface/popular?ps=40&pn=1"
    );
    const list = (j?.data?.list || []).map((it, i) => ({
      rank: i + 1,
      title: it.title,
      tname: it.tname,
      owner: it.owner?.name || "",
      view: it.stat?.view || 0,
      like: it.stat?.like || 0,
      url: it.bvid
        ? `https://www.bilibili.com/video/${it.bvid}`
        : `https://www.bilibili.com/video/av${it.aid}`,
      cover: it.pic || "",
      desc: (it.desc || "").slice(0, 80),
    }));
    return { videos: list, ok: true };
  } catch (e) {
    return { videos: [], ok: false, err: String(e.message || e) };
  }
}

// ---- Steam 在线榜（热门游戏，全球同时在线） ----
async function crawlSteam() {
  try {
    const j = await getJson(
      "https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/"
    );
    const list = (j?.response?.ranks || []).slice(0, 30).map((r) => ({
      rank: r.rank,
      appid: r.appid,
      name: NAME_MAP[r.appid] || `App ${r.appid}`,
      peak: r.peak_in_game,
      image: `https://cdn.cloudflare.steamstatic.com/steam/apps/${r.appid}/capsule_231x87.jpg`,
      url: `https://store.steampowered.com/app/${r.appid}/`,
    }));
    return { games: list, ok: true };
  } catch (e) {
    return { games: [], ok: false, err: String(e.message || e) };
  }
}

// ---- YouTube 热门（Trending，无需 key） ----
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
    const resp = await fetch(
      "https://www.youtube.com/feed/trending?gl=US&hl=en",
      {
        headers: {
          ...UA,
          "Accept-Language": "en-US,en;q=0.9",
          Cookie: "CONSENT=YES+",
        },
        signal: AbortSignal.timeout(TIMEOUT),
      }
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const html = await resp.text();
    const m = html.match(/var\s+ytInitialData\s*=\s*(\{.*?\});<\/script>/s);
    if (!m) throw new Error("no ytInitialData");
    const data = JSON.parse(m[1]);
    const list = [];
    for (const v of walk(data)) {
      list.push({
        rank: list.length + 1,
        videoId: v.videoId,
        title: v.title?.runs?.[0]?.text || "",
        channel: v.ownerText?.runs?.[0]?.text || "",
        viewText: v.viewCountText?.simpleText || "",
        length: v.lengthText?.simpleText || "",
        published: v.publishedTimeText?.simpleText || "",
        thumb: v.thumbnail?.thumbnails?.slice(-1)[0]?.url || "",
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
      });
    }
    return { youtube: list, ok: true };
  } catch (e) {
    return { youtube: [], ok: false, err: String(e.message || e) };
  }
}

// ---- GitHub 热门项目（trending，HTML 解析） ----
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
    const articles =
      html.match(/<article class="Box-row">[\s\S]*?<\/article>/g) || [];
    const list = articles
      .map((a) => {
        const repo = a.match(
          /<h2[^>]*>[\s\S]*?<a[^>]*href="\/([^"]+)"[^>]*>/
        )?.[1];
        const desc = decodeEntities(
          (a.match(/<p[ >][^>]*>([\s\S]*?)<\/p>/) || [])[1]
            ?.replace(/<[^>]+>/g, "")
            .trim() || ""
        );
        const lang = a.match(
          /itemprop="programmingLanguage"[^>]*>([^<]+)</
        )?.[1];
        const stars = a.match(
          /href="\/[^"]+\/stargazers"[^>]*>[\s\S]*?<\/svg>\s*([\d,]+)/
        )?.[1];
        const today = a.match(/([\d,]+)\s*stars?\s+today/)?.[1];
        return {
          repo,
          desc,
          lang: lang?.trim() || "",
          stars: stars || null,
          today: today || null,
          url: repo ? `https://github.com/${repo}` : "",
        };
      })
      .filter((x) => x.repo);
    return { github: list, ok: true };
  } catch (e) {
    return { github: [], ok: false, err: String(e.message || e) };
  }
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function run() {
  const [baidu, bili, steam, youtube, github] = await Promise.all([
    crawlBaidu(),
    crawlBili(),
    crawlSteam(),
    crawlYoutube(),
    crawlGithub(),
  ]);

  const out = {
    updatedAt: new Date().toISOString(),
    sources: {
      baidu: baidu.ok ? "ok" : "error: " + baidu.err,
      bili: bili.ok ? "ok" : "error: " + bili.err,
      steam: steam.ok ? "ok" : "error: " + steam.err,
      youtube: youtube.ok ? "ok" : "error: " + youtube.err,
      github: github.ok ? "ok" : "error: " + github.err,
    },
    news: baidu.news,
    videos: bili.videos,
    games: steam.games,
    youtube: youtube.youtube,
    github: github.github,
  };

  await fs.mkdir(DATA, { recursive: true });
  if (process.env.NO_HISTORY !== "1") {
    await fs.mkdir(HISTORY, { recursive: true });
    await fs.writeFile(
      path.join(HISTORY, `${stamp()}.json`),
      JSON.stringify(out, null, 2)
    );
  }
  await fs.writeFile(path.join(DATA, "latest.json"), JSON.stringify(out, null, 2));
  return out;
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const out = await run();
  console.log(
    `[crawl] 新闻 ${out.news.length} | 内容 ${out.videos.length} | 游戏 ${out.games.length} | YouTube ${out.youtube.length} | GitHub ${out.github.length}`
  );
  if (Object.values(out.sources).some((s) => s.startsWith("error"))) {
    console.log("[crawl] 部分源失败:", JSON.stringify(out.sources, null, 2));
  }
}

export { run };
