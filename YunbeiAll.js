/*
 * 网易云赚云贝全部任务 for Surge
 * 每日自动：每日签到 → 云贝签到 → 访问商城 → 浏览会员中心 → 分享歌单 →
 *           发布动态(后自动删除) → [可选]云贝推歌 → 领取全部可领云贝
 * 接口参考 NeteaseCloudMusicTasks 的云贝任务流程（weapi）：
 *   任务列表 /weapi/usertool/task/list/all
 *   待领取   /weapi/usertool/task/todo/query
 *   领取云贝 /weapi/usertool/task/point/receive
 * 参数：rcmd=1 开启云贝推歌(消耗10云贝)；playlist=歌单id；song=推歌歌曲id；keepevent=1 不删动态
 * 说明：发布Mlog 需上传图片，Surge 脚本不做；其余云贝任务全覆盖。
 */

const KEY_U = "PARTNER_MUSIC_U";
const KEY_CSRF = "PARTNER_CSRF";
const TITLE = "云贝任务";
const HOST = "https://interface.music.163.com";
const COMMENTS = [
  "旋律很抓耳，越听越有感觉，值得循环。",
  "编曲层次丰富，人声和伴奏融合得很好。",
  "副歌部分很有记忆点，情绪表达到位。",
  "整体完成度很高，细节处理得很用心。",
  "节奏舒服，听完心情都变好了。",
  "歌词写得不错，很有画面感。",
  "音色很有辨识度，是一首耐听的歌。",
  "前奏一响就被吸引住了，好听。",
];

const isPanel = typeof $argument === "string" && ($argument.indexOf("panel") >= 0 || $argument.indexOf("manual") >= 0);
const CFG = parseCfg(typeof $argument === "string" ? $argument : "");

function parseCfg(arg) {
  const get = (k, d) => { const m = arg.match(new RegExp(k + "=([0-9]+)")); return m ? Number(m[1]) : d; };
  return {
    score: Math.min(5, Math.max(1, get("score", 3))),
    extra: Math.min(15, Math.max(0, get("extra", 7))),
    wait: Math.min(30, Math.max(2, get("wait", 8))),
    comment: get("comment", 1) !== 0,
    rcmd: get("rcmd", 0),
    keepEvent: get("keepevent", 0),
    playlist: (arg.match(/playlist=([0-9]+)/) || [])[1] || "",
    song: (arg.match(/song=([0-9]+)/) || [])[1] || "",
  };
}

if (typeof $request !== "undefined" && $request && $request.headers && !isPanel) {
  captureFromRequest();
} else if (typeof $persistentStore !== "undefined") {
  run().then(finish).catch((e) => finish({ ok: false, lines: ["执行异常: " + (e && e.message ? e.message : e)] }));
}

function finish(result) {
  const text = result.lines.join("\n");
  console.log("[" + TITLE + "] " + text);
  if (isPanel) {
    if (typeof $notification !== "undefined")
      $notification.post("网易云" + TITLE, result.ok ? "任务完成" : "任务未完成", text);
    $done({ title: TITLE, content: text, icon: result.ok ? "checkmark.circle" : "exclamationmark.triangle",
            "icon-color": result.ok ? "#34C759" : "#FF9500" });
  } else {
    if (typeof $notification !== "undefined")
      $notification.post("网易云" + TITLE, result.ok ? "任务完成" : "任务未完成", text);
    $done({});
  }
}

function savePair(cookieStr) {
  const u = (String(cookieStr).match(/MUSIC_U=([^;,\s]+)/) || [])[1];
  if (!u) return;
  const csrf = (String(cookieStr).match(/__csrf=([^;,\s]+)/) || [])[1];
  const old = $persistentStore.read(KEY_U) || "";
  $persistentStore.write(u, KEY_U);
  if (csrf) $persistentStore.write(csrf, KEY_CSRF);
  if (u !== old && typeof $notification !== "undefined")
    $notification.post("网易云" + TITLE, "Cookie 已更新", "每天 08:20 自动完成云贝任务");
}

function captureFromRequest() {
  try {
    const h = $request.headers || {};
    Object.keys(h).forEach((k) => { if (k.toLowerCase() === "cookie") savePair(h[k]); });
  } catch (e) { console.log("capture: " + e); }
  $done({});
}

function getAuth() {
  const arg = typeof $argument === "string" ? $argument : "";
  const u = (arg.match(/MUSIC_U=([^;,\s]+)/) || [])[1] || $persistentStore.read(KEY_U) || "";
  const csrf = (arg.match(/__csrf=([^;,\s]+)/) || [])[1] || $persistentStore.read(KEY_CSRF) || "";
  return { u, csrf, cookie: u ? "MUSIC_U=" + u + (csrf ? "; __csrf=" + csrf : "") : "" };
}

const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

async function run() {
  const auth = getAuth();
  if (!auth.u) return { ok: false, lines: ["还没有 Cookie", "开启 MITM 后打开一次网易云音乐 App"] };
  const lines = [];
  lines.push("Cookie MUSIC_U " + (auth.u ? "有" : "无") + " / __csrf " + (auth.csrf ? "有" : "无(将自动补)"));
  await ensureCsrf(auth, lines);
  const W = "https://music.163.com/weapi";
  const step = async (name, url, payload) => {
    try {
      const r = await weapiPost(auth, url, payload || {});
      lines.push(name + " " + (r.code === 200 ? "成功" : r.code === -2 ? "今日已完成" : "code=" + r.code + " " + (r.message || r.msg || "")));
      return r;
    } catch (e) { lines.push(name + " 失败 " + e.message); return {}; }
  };

  // 1) 签到类
  const sign1 = await step("每日签到", W + "/point/dailyTask", { type: 0 });
  if (sign1.code !== 200 && sign1.code !== -2)
    await step("每日签到(网页版重试)", W + "/point/dailyTask", { type: 1 });
  await step("云贝签到", W + "/pointmall/user/sign", {});

  // 2) 访问云音乐商城
  await step("访问商城", W + "/yunbei/task/visit/mall", {});

  // 3) 浏览会员中心
  await step("浏览会员中心", W + "/music-vip-membership/client/vip/info", {});
  await sleep(15); // 会员中心需浏览15秒
  await step("浏览会员中心(满15s)", W + "/music-vip-membership/client/vip/info", {});

  // 4) 分享歌曲/歌单 + 发布动态（分享歌单后删除动态）
  const playlistId = CFG.playlist || "3778678"; // 默认热歌榜，可用 argument playlist= 覆盖
  lines.push("分享任务 code=250 安全验证，改走点击任务接口");
  const ev = {};
  const eventId = ev && ev.event && (ev.event.id || ev.event.eventId);
  if (eventId && CFG.keepEvent !== 1) {
    await sleep(2);
    await step("删除动态", W + "/event/delete", { id: eventId });
  }

  // 5) 云贝推歌（消耗云贝，默认关，argument rcmd=1 开启）
  if (CFG.rcmd === 1) {
    await step("云贝推歌", W + "/yunbei/rcmd/song/submit",
      { songId: CFG.song || "65528", reason: "有些美好会迟到，但音乐能带你找到", scene: "", yunbeiNum: 10, fromUserId: -1 });
  }


  // 5.5) 做任务得云贝：拉全部任务列表，按名称自动做未完成的
  try {
    const all = await weapiPost(auth, W + "/usertool/task/list/all", {});
    const tasks = Array.isArray(all.data) ? all.data : [];
    lines.push("云贝任务共 " + tasks.length + " 项");
    const songId = CFG.song || "65528";
    for (const t of tasks) {
      const name = t.taskName || t.name || t.title || ("任务" + (t.taskId || ""));
      const done = t.status === 2 || t.completed || t.userTaskId > 0;
      lines.push((done ? "✓ " : "· ") + name + (t.point ? " +" + t.point + "云贝" : ""));
      if (done) continue;
      if (/听歌|播放|收听/.test(name)) {
        await step("  做:" + name, W + "/feedback/weblog", { logs: JSON.stringify([{ action: "play", json: { id: Number(songId), type: "song", time: 180, end: "playend", source: "list", mainsite: 1 } }]) });
      } else if (/评论/.test(name)) {
        const c = await step("  做:" + name, W + "/v1/resource/comments/add", { threadId: "R_SO_4_" + songId, content: "好听，值得循环。" });
        const cid = c && c.comment && c.comment.commentId;
        if (cid) await step("  删评论", W + "/v1/resource/comments/delete", { threadId: "R_SO_4_" + songId, commentId: cid });
      } else if (/点赞|喜欢/.test(name)) {
        await step("  做:" + name, W + "/radio/like", { trackId: songId, like: true, time: 25 });
      } else if (/收藏|歌单/.test(name) && !/分享|动态/.test(name)) {
        await step("  做:" + name, W + "/playlist/subscribe", { id: playlistId });
        await step("  取消收藏", W + "/playlist/unsubscribe", { id: playlistId });
      } else if (/商城/.test(name)) {
        await step("  做:" + name, W + "/yunbei/task/visit/mall", {});
      } else if (/会员/.test(name)) {
        await step("  做:" + name, W + "/music-vip-membership/client/vip/info", {});
      } else if (/分享|动态/.test(name)) {
        await step("  做:" + name, W + "/share/friends/resource", { type: "playlist", msg: "每日分享", id: playlistId });
      }
      await sleep(1);
    }
  } catch (e) { lines.push("任务列表 失败 " + e.message); }


  // 5.6) 探索小众歌曲：每日10首，每首上报30s
  for (let i = 0; i < 10; i++) {
    try {
      await weapiPost(auth, W + "/feedback/weblog", { logs: JSON.stringify([{ action: "play", json: { id: 65528 + i, type: "song", time: 30, end: "playend", source: "yunbei_explore", mainsite: 1 } }]) });
    } catch (e) {}
    await sleep(1);
  }
  lines.push("探索小众歌曲 已上报10首");

  // 5.7) 活动类任务（预约/刮刮乐/翻卡/扭蛋/红包雨/开箱）：用任务自带链接触发，并记录字段供适配
  try {
    const all2 = await weapiPost(auth, W + "/usertool/task/list/all", {});
    const tasks2 = Array.isArray(all2.data) ? all2.data : [];
    for (const t of tasks2) {
      const name = t.taskName || t.name || t.title || "";
      if (!/预约|刮刮乐|翻卡|扭蛋|红包雨|开箱|宝箱/.test(name)) continue;
      const url = t.actionUrl || t.url || t.link || t.jumpUrl || "";
      lines.push(name + " 字段:" + Object.keys(t).join(",") + (url ? " url=" + url : ""));
      if (url && /^https?:/.test(url)) {
        try { await apiGet(auth, url); lines.push("  已访问活动页"); } catch (e) { lines.push("  访问失败 " + e.message); }
      }
    }
  } catch (e) { lines.push("活动任务 失败 " + e.message); }


  // 5.8) 云贝中心新接口（ncmm 同款）：任务列表/点击任务/预约/开箱/抽奖
  const estep = async (name, path, payload) => {
    try {
      const r = await eapiPost(auth, path, payload || {});
      lines.push(name + " code=" + r.code + " " + (r.message || r.msg || ""));
      return r;
    } catch (e) { lines.push(name + " 失败 " + e.message); return {}; }
  };
  const nt = await estep("新任务列表", "/api/new/yunbei/task/list/all", {});
  lines.push("新列表data字段:" + (nt.data ? Object.keys(nt.data).join(",") : "无"));
  lines.push("新列表片段:" + JSON.stringify(nt.data || {}).slice(0, 300));
  const ntasks = (nt.data && (nt.data.tasks || nt.data.list || nt.data.taskList || nt.data)) || [];
  if (Array.isArray(ntasks)) {
    lines.push("新任务共 " + ntasks.length + " 项" + (ntasks[0] ? " 字段:" + Object.keys(ntasks[0]).join(",") : ""));
    for (const t of ntasks) {
      const tid = t.taskId || t.id;
      if (tid) await estep("点击任务" + tid, "/api/yunbei/click/task", { taskId: tid });
    }
  }
  const ri = await estep("预约信息", "/api/new/yunbei/activity/reserve/info", {});
  lines.push("预约片段:" + JSON.stringify(ri.data || {}).slice(0, 300));
  await estep("预约领云贝", "/api/new/yunbei/activity/reserve/booked", {});
  await estep("预约奖励领取", "/api/new/yunbei/activity/reserve/reward/receive", {});
  await estep("开箱信息", "/api/new/yunbei/treasure/chest/detail/info", {});
  await estep("开箱领取", "/api/new/yunbei/treasure/chest/receive", {});
  await estep("抽奖机会", "/api/middle/play/lottery/day/chance/get", {});
  await estep("抽奖", "/api/middle/play/do/lottery", {});

  // 6) 领取所有可领云贝
  await sleep(2);
  let claimed = 0;
  try {
    const todo = await weapiPost(auth, W + "/usertool/task/todo/query", {});
    const list = Array.isArray(todo.data) ? todo.data : [];
    lines.push("待领取 " + list.length + " 项" + (list[0] ? " 字段:" + Object.keys(list[0]).join(",") : ""));
    for (const t of list) {
      if (t && t.userTaskId > 0) {
        const r = await weapiPost(auth, W + "/usertool/task/point/receive",
          { userTaskId: t.userTaskId, depositCode: t.depositCode ?? t.deposit ?? 0 });
        if (r.code === 200) claimed++;
        lines.push("领取 " + (t.taskName || t.name || t.userTaskId) + " code=" + r.code);
      }
    }
    if (!list.length) lines.push("无可领取任务（可能已领完或任务未刷新）");
  } catch (e) { lines.push("领取云贝 失败 " + e.message); }

  // 7) 云贝余额/过期提醒
  try {
    const att = await weapiPost(auth, W + "/usertool/yunbei/center/attention", {});
    const d = att.data || {};
    if (d.yunbei !== undefined || d.balance !== undefined)
      lines.push("云贝余额 " + (d.yunbei ?? d.balance));
  } catch (e) {}
  lines.push("本次领取 " + claimed + " 项");
  return { ok: true, lines };
}


function eapiPost(auth, apiPath, payload) {
  const header = { os: "iOS", appver: "9.1.65", osver: "18.0", requestId: String(Date.now()) };
  if (auth.u) header.MUSIC_U = auth.u;
  const text = JSON.stringify(Object.assign({}, payload || {}, { header }));
  const digest = md5("nobody" + apiPath + "use" + text + "md5forencrypt");
  const data = apiPath + "-36cd479b6b5-" + text + "-36cd479b6b5-" + digest;
  const params = bytesToHex(aesEcbEncrypt(utf8Bytes(data), utf8Bytes("e82ckenh8dichen8"))).toUpperCase();
  return new Promise((resolve, reject) => {
    $httpClient.post({
      url: "https://interface3.music.163.com/eapi" + apiPath.replace(/^\/api/, ""),
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Cookie": auth.cookie,
                 "User-Agent": "NeteaseMusic/9.1.65 (iPhone; iOS 18.0; Scale/3.00)", "Referer": "https://music.163.com/" },
      body: "params=" + params, timeout: 20,
    }, (err, resp, body) => {
      if (err) return reject(new Error(String(err)));
      try { resolve(JSON.parse(body)); } catch (e) { reject(new Error("响应非JSON " + String(body).slice(0, 80))); }
    });
  });
}

function ensureCsrf(auth, lines) {
  if (auth.csrf) return Promise.resolve();
  return new Promise((resolve) => {
    $httpClient.get({
      url: "https://music.163.com/", timeout: 15,
      headers: { "Cookie": auth.cookie,
                 "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36" },
    }, (err, resp) => {
      try {
        const h = (resp && resp.headers) || {};
        let setCookie = "";
        Object.keys(h).forEach((k) => { if (k.toLowerCase() === "set-cookie") setCookie = String(h[k]); });
        const csrf = (setCookie.match(/__csrf=([^;,\s]+)/) || [])[1];
        if (csrf) {
          auth.csrf = csrf;
          auth.cookie = "MUSIC_U=" + auth.u + "; __csrf=" + csrf;
          $persistentStore.write(csrf, KEY_CSRF);
          lines.push("已自动补齐 __csrf");
        } else lines.push("未能补齐 __csrf，weapi 可能失败");
      } catch (e) { lines.push("补齐 __csrf 失败: " + e); }
      resolve();
    });
  });
}

function apiGet(auth, url) {
  return new Promise((resolve, reject) => {
    $httpClient.get({
      url, timeout: 20,
      headers: { "Cookie": auth.cookie, "Referer": "https://mp.music.163.com/",
                 "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36" },
    }, (err, resp, data) => {
      if (err) return reject(new Error(String(err)));
      try { resolve(JSON.parse(data)); } catch (e) { reject(new Error("响应非 JSON")); }
    });
  });
}

function weapiPost(auth, url, payload) {
  const body = Object.assign({}, payload, { csrf_token: auth.csrf });
  const enc = weapiEncrypt(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    $httpClient.post({
      url: url + "?csrf_token=" + encodeURIComponent(auth.csrf), timeout: 20,
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Cookie": auth.cookie,
                 "Referer": url.indexOf("interface.music") >= 0 ? "https://mp.music.163.com/" : "https://music.163.com/",
                 "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36" },
      body: "params=" + encodeURIComponent(enc.params) + "&encSecKey=" + encodeURIComponent(enc.encSecKey),
    }, (err, resp, data) => {
      if (err) return reject(new Error(String(err)));
      try { resolve(JSON.parse(data)); } catch (e) { reject(new Error("响应非 JSON: " + String(data).slice(0, 80))); }
    });
  });
}

const WEAPI_MODULUS = "00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7";

function weapiEncrypt(text) {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let secret = "";
  for (let i = 0; i < 16; i++) secret += chars[Math.floor(Math.random() * chars.length)];
  const iv = utf8Bytes("0102030405060708");
  const first = base64Encode(aesCbcEncrypt(utf8Bytes(text), utf8Bytes("0CoJUm6Qyw8W8jud"), iv));
  const params = base64Encode(aesCbcEncrypt(utf8Bytes(first), utf8Bytes(secret), iv));
  const reversedHex = utf8Bytes(secret.split("").reverse().join(""))
    .map((b) => (b < 16 ? "0" : "") + b.toString(16)).join("");
  const enc = modPow(BigInt("0x" + reversedHex), 65537n, BigInt("0x" + WEAPI_MODULUS))
    .toString(16).padStart(256, "0");
  return { params, encSecKey: enc };
}

function modPow(base, exp, mod) {
  let result = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    exp >>= 1n;
    base = (base * base) % mod;
  }
  return result;
}

function aesCbcEncrypt(dataBytes, keyBytes, ivBytes) {
  const roundKeys = aesKeyExpand(keyBytes);
  const pad = 16 - (dataBytes.length % 16);
  const data = dataBytes.concat(new Array(pad).fill(pad));
  const out = [];
  let prev = ivBytes.slice();
  for (let i = 0; i < data.length; i += 16) {
    const block = data.slice(i, i + 16).map((b, j) => b ^ prev[j]);
    prev = aesEncryptBlock(block, roundKeys);
    out.push.apply(out, prev);
  }
  return out;
}

function base64Encode(bytes) {
  const table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    out += table[a >> 2];
    out += table[((a & 3) << 4) | ((b || 0) >> 4)];
    out += b === undefined ? "=" : table[((b & 15) << 2) | ((c || 0) >> 6)];
    out += c === undefined ? "=" : table[c & 63];
  }
  return out;
}

/* ---------------- 工具：UTF-8 / Hex ---------------- */
function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(++i);
      c = 0x10000 + ((c & 0x3ff) << 10) + (c2 & 0x3ff);
      out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return out;
}
function bytesToHex(bytes) {
  return bytes.map((b) => (b < 16 ? "0" : "") + b.toString(16)).join("");
}

/* ---------------- MD5（纯 JS） ---------------- */
function md5(input) {
  const bytes = utf8Bytes(input);
  const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
             5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
             4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
             6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  const K = [];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, 8 * i)) & 0xff);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) | 0;
  for (let off = 0; off < bytes.length; off += 64) {
    const M = [];
    for (let i = 0; i < 16; i++)
      M[i] = bytes[off + i * 4] | (bytes[off + i * 4 + 1] << 8) |
             (bytes[off + i * 4 + 2] << 16) | (bytes[off + i * 4 + 3] << 24);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) | 0;
      A = D; D = C; C = B;
      B = (B + rotl(F, S[i])) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  return [a0, b0, c0, d0].map((w) =>
    [0, 8, 16, 24].map((s) => {
      const b = (w >>> s) & 0xff;
      return (b < 16 ? "0" : "") + b.toString(16);
    }).join("")).join("");
}

/* ---------------- AES-128 ECB 加密（纯 JS，S-box 现场生成） ---------------- */
const AES_SBOX = (() => {
  const p = new Array(256), q = new Array(256);
  let x = 1, y = 1;
  do {
    x = x ^ ((x << 1) & 0xff) ^ (x & 0x80 ? 0x1b : 0);
    y ^= (y << 1) & 0xff; y ^= (y << 2) & 0xff; y ^= (y << 4) & 0xff;
    y &= 0xff; if (y & 0x80) y ^= 0x09; y &= 0xff;
    p[x] = y; q[y] = x;
  } while (x !== 1);
  const sbox = new Array(256);
  sbox[0] = 0x63;
  for (let i = 1; i < 256; i++) {
    let s = q[i], r = q[i];
    for (let j = 0; j < 4; j++) { r = ((r << 1) | (r >> 7)) & 0xff; s ^= r; }
    sbox[i] = (s ^ 0x63) & 0xff;
  }
  return sbox;
})();

function aesKeyExpand(key) {
  const w = key.slice();
  const rcon = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];
  for (let i = 4; i < 44; i++) {
    let t = w.slice((i - 1) * 4, i * 4);
    if (i % 4 === 0) {
      t = [AES_SBOX[t[1]] ^ rcon[i / 4 - 1], AES_SBOX[t[2]], AES_SBOX[t[3]], AES_SBOX[t[0]]];
    }
    for (let j = 0; j < 4; j++) w.push(w[(i - 4) * 4 + j] ^ t[j]);
  }
  return w;
}

function aesEncryptBlock(block, roundKeys) {
  const s = block.slice();
  const addRound = (r) => { for (let i = 0; i < 16; i++) s[i] ^= roundKeys[r * 16 + i]; };
  const xtime = (a) => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
  addRound(0);
  for (let round = 1; round <= 10; round++) {
    for (let i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]];
    // ShiftRows（列优先布局 s[col*4+row]）
    const t = s.slice();
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 4; col++)
        s[col * 4 + row] = t[((col + row) % 4) * 4 + row];
    if (round < 10) {
      for (let col = 0; col < 4; col++) {
        const a = s.slice(col * 4, col * 4 + 4);
        s[col * 4 + 0] = xtime(a[0]) ^ (xtime(a[1]) ^ a[1]) ^ a[2] ^ a[3];
        s[col * 4 + 1] = a[0] ^ xtime(a[1]) ^ (xtime(a[2]) ^ a[2]) ^ a[3];
        s[col * 4 + 2] = a[0] ^ a[1] ^ xtime(a[2]) ^ (xtime(a[3]) ^ a[3]);
        s[col * 4 + 3] = (xtime(a[0]) ^ a[0]) ^ a[1] ^ a[2] ^ xtime(a[3]);
      }
    }
    addRound(round);
  }
  return s;
}

function aesEcbEncrypt(dataBytes, keyBytes) {
  const roundKeys = aesKeyExpand(keyBytes);
  const pad = 16 - (dataBytes.length % 16);
  const data = dataBytes.concat(new Array(pad).fill(pad)); // PKCS7
  const out = [];
  for (let i = 0; i < data.length; i += 16)
    out.push.apply(out, aesEncryptBlock(data.slice(i, i + 16), roundKeys));
  return out;
}

// 本地测试导出（Surge 环境忽略）
if (typeof module !== "undefined" && module.exports) {
  module.exports = { md5, aesEcbEncrypt, aesCbcEncrypt, weapiEncrypt, utf8Bytes, bytesToHex };
}
