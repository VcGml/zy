/*
 * 网易云音乐合伙人任务 for Surge
 * 每日自动：签到 → 听歌上报(PLAY_END) → 评分(默认3星) → 评论(随评分同步)
 * 接口参考 ncmm / ncmp 的音乐合伙人流程：
 *   基础任务 GET  interface.music.163.com/api/music/partner/daily/task/get
 *   额外任务 GET  interface.music.163.com/api/music/partner/extra/wait/evaluate/work/list
 *   听歌上报 POST interface.music.163.com/weapi/partner/resource/interact/report
 *   评分评论 POST interface.music.163.com/weapi/music/partner/work/evaluate
 *   每日签到 POST music.163.com/weapi/point/dailyTask
 *   云贝签到 POST music.163.com/weapi/pointmall/user/sign
 * 参数（模块脚本 argument 可改）：score=3&extra=7&wait=8&comment=1
 *   score 评分星级 1-5；extra 额外任务上限(0-15)；wait 每首间隔秒；comment 0=不评论
 */

const KEY_U = "PARTNER_MUSIC_U";
const KEY_CSRF = "PARTNER_CSRF";
const KEY_FULL = "PARTNER_FULL_COOKIE";
const TITLE = "音乐合伙人";
const HOST = "https://interface.music.163.com";
const COMMENT_OPEN = ["旋律很抓耳","编曲层次丰富","副歌很有记忆点","整体完成度很高","节奏很舒服","人声质感不错","前奏一响就被吸引","这首的氛围感拉满","越听越有味道","制作很精良","和声处理得细腻","鼓点恰到好处","歌词写得很走心","转音处理得很自然","尾奏收得漂亮"];
const COMMENT_MID = ["人声和伴奏融合得很好","情绪表达到位","细节处理得很用心","听完心情都变好了","很有画面感","层次递进很自然","音色辨识度很高","编排不落俗套","情感浓度刚刚好","旋律线条很流畅","低音部分很稳","高音部分很亮","节奏律动感强","意境营造得好","完成度超出预期"];
const COMMENT_END = ["值得循环。","已经加入歌单。","推荐给朋友了。","会再多听几遍。","期待后续作品。","听完意犹未尽。","适合单曲循环。","越品越有感觉。","是一首耐听的歌。","给个好评。"];
const _usedComments = new Set();
function nextComment() {
  for (let i = 0; i < 50; i++) {
    const c = COMMENT_OPEN[Math.floor(Math.random()*COMMENT_OPEN.length)] + "，" +
              COMMENT_MID[Math.floor(Math.random()*COMMENT_MID.length)] + "，" +
              COMMENT_END[Math.floor(Math.random()*COMMENT_END.length)];
    if (!_usedComments.has(c)) { _usedComments.add(c); return c; }
  }
  return COMMENT_OPEN[Date.now() % COMMENT_OPEN.length] + "，不错的一首歌。";
}

const isPanel = typeof $argument === "string" && ($argument.indexOf("panel") >= 0 || $argument.indexOf("manual") >= 0);
const CFG = parseCfg(typeof $argument === "string" ? $argument : "");

function parseCfg(arg) {
  const get = (k, d) => { const m = arg.match(new RegExp(k + "=([0-9]+)")); return m ? Number(m[1]) : d; };
  return {
    score: Math.min(5, Math.max(1, get("score", 3))),
    extra: Math.min(15, Math.max(0, get("extra", 7))),
    wait: Math.min(30, Math.max(2, get("wait", 8))),
    comment: get("comment", 1) !== 0,
    signOnly: arg.indexOf("signonly") >= 0,
    debug: arg.indexOf("debug") >= 0,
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
  // 只保留字段最全的那份 Cookie，避免短 Cookie 覆盖掉 App 的设备标识
  const oldFull = $persistentStore.read(KEY_FULL) || "";
  if (String(cookieStr).length > 60 &&
      (oldFull.indexOf(u) < 0 || String(cookieStr).length >= oldFull.length))
    $persistentStore.write(String(cookieStr), KEY_FULL);
  if (csrf) $persistentStore.write(csrf, KEY_CSRF);
  if (u !== old && typeof $notification !== "undefined")
    $notification.post("网易云" + TITLE, "Cookie 已更新", "每天 08:10 自动听歌评分评论签到");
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
  const full = $persistentStore.read(KEY_FULL) || "";
  let cookie = full && full.indexOf(u) >= 0 ? full
    : (u ? "MUSIC_U=" + u : "");
  if (cookie && csrf && cookie.indexOf("__csrf=") < 0) cookie += "; __csrf=" + csrf;
  return { u, csrf, cookie };
}

const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

async function run() {
  const auth = getAuth();
  if (!auth.u) return { ok: false, lines: ["还没有 Cookie", "开启 MITM 后打开一次网易云音乐 App"] };
  const lines = [];
  const _push = lines.push.bind(lines);
  lines.push = (...items) => { items.forEach((i) => console.log("[合伙人] " + i)); return _push(...items); };
  await ensureCsrf(auth, lines);
  lines.push("Cookie 字段 " + auth.cookie.split(";").filter(Boolean).length + " 个" +
             (auth.cookie.split(";").filter(Boolean).length > 2 ? "（含设备标识）" : "（仅 MUSIC_U/__csrf，建议打开一次 App 重抓）"));

  // 1) 签到（每日 + 云贝，已签到返回 -2 属正常）
  for (const [name, url, payload] of [
    ["每日签到", "https://music.163.com/weapi/point/dailyTask", { type: 0 }],
    ["云贝签到", "https://music.163.com/weapi/pointmall/user/sign", {}],
  ]) {
    try {
      const r = await weapiPost(auth, url, payload);
      lines.push(name + " " + (r.code === 200 ? "成功" : r.code === -2 ? "今日已签" : "code=" + r.code));
    } catch (e) { lines.push(name + " 失败 " + e.message); }
  }

  if (CFG.signOnly) return { ok: true, lines };
  // 1.5) 每日分享推荐一首歌曲（笔记写满20字），随后删除对应笔记
  try {
    const note = "今日推荐这首歌给大家，旋律动听歌词走心，越听越有感觉，值得单曲循环一整天。";
    let songId = "65528";
    try {
      const acc = await weapiPost(auth, "https://music.163.com/weapi/w/nuser/account/get", {});
      const uid = acc.profile && acc.profile.userId;
      if (uid) {
        const like = await weapiPost(auth, "https://music.163.com/weapi/song/like/get", { uid });
        const ids = like.ids || [];
        if (ids.length) songId = String(ids[Math.floor(Math.random() * ids.length)]);
        lines.push("红心歌曲共 " + ids.length + " 首，随机选 id=" + songId);
      }
    } catch (e) { lines.push("获取红心歌曲失败 " + e.message); }
    let pic = "";
    try {
      const det = await weapiPost(auth, "https://music.163.com/weapi/v3/song/detail",
        { c: JSON.stringify([{ id: songId }]) });
      const song = det.songs && det.songs[0];
      pic = (song && song.al && song.al.picUrl) || "";
      if (pic) lines.push("随机配图 " + pic);
    } catch (e) { lines.push("获取配图失败 " + e.message); }
    const sharePayload = { type: "song", msg: note, id: songId };
    if (pic) {
      try {
        const picInfo = await uploadPic(auth, pic, lines);
        if (picInfo) sharePayload.pics = JSON.stringify([picInfo]);
      } catch (e) { lines.push("配图上传失败 " + e.message); }
    }
    let ev = await eapiPost(auth, "/api/note/share/friends/resource", sharePayload);
    // code=250 是分享风控，立刻换接口重试只会加重，不再重试
    if (ev.code !== 200 && ev.code !== 250)
      ev = await weapiPost(auth, "https://music.163.com/weapi/share/friends/resource",
        sharePayload);
    const eid = ev.event && (ev.event.id || ev.event.eventId);
    lines.push("发布带音乐笔记 " + (ev.code === 200 ? "成功" : "code=" + ev.code + " " + (ev.message || ev.msg || "")) +
               " 笔记" + note.length + "字");
    if (eid) {
      await sleep(2);
      let del = await eapiPost(auth, "/api/event/delete", { id: eid });
      if (del.code !== 200)
        del = await weapiPost(auth, "https://music.163.com/weapi/event/delete", { id: eid });
      lines.push("删除笔记 " + (del.code === 200 ? "成功" : "code=" + del.code));
    }
  } catch (e) { lines.push("发布带音乐笔记 失败 " + e.message); }


  // 1.6) 黑胶乐签（月签打卡）
  try {
    const hist = await eapiPost(auth, "/api/vipnewcenter/app/level/user/checkin/history/detail", {});
    const d = (hist && hist.data) || {};
    lines.push("黑胶乐签 " + ((hist && hist.code) === 200 ? "已签到" : "code=" + (hist && hist.code)) + (d.monthCheckInTotalDay != null ? " 本月打卡" + d.monthCheckInTotalDay + "天" : "") +
               ((hist && hist.code) !== 200 ? " " + ((hist && (hist.message || hist.msg)) || "") : ""));
    const vip = await weapiPost(auth, "https://music.163.com/weapi/music-vip-membership/client/vip/info", {});
    lines.push("会员中心 " + ((vip && vip.code) === 200 ? "已签到" : "code=" + (vip && vip.code)));
    const prize = await eapiPost(auth, "/api/vipnewcenter/app/level/user/checkin/month-prize/list", {});
    lines.push("黑胶月签奖励 " + ((prize && prize.code) === 200 ? "已领取/正常" : "code=" + (prize && prize.code)));
  } catch (e) { lines.push("黑胶乐签 失败 " + e.message); }

  if (CFG.debug) {
    lines.unshift("Cookie: MUSIC_U " + (auth.u ? "有(" + auth.u.length + "字符)" : "无") +
                  " / __csrf " + (auth.csrf ? "有" : "无"));
    try {
      const daily = await apiGet(auth, HOST + "/api/music/partner/daily/task/get");
      const t = daily.data || {};
      lines.push("合伙人任务 code=" + daily.code + " " + (daily.message || daily.msg || "") +
                 " 进度 " + (t.completedCount ?? "-") + "/" + (t.count ?? "-"));
    } catch (e) { lines.push("合伙人任务 请求失败 " + e.message); }
    return { ok: true, lines };
  }

  // 2) 基础任务：听歌 + 评分 + 评论
  const daily = await apiGet(auth, HOST + "/api/music/partner/daily/task/get");
  if (daily.code !== 200)
    return { ok: false, lines: lines.concat("合伙人任务 code=" + daily.code + " " + (daily.message || daily.msg || "")) };
  const task = daily.data || {};
  const works = Array.isArray(task.works) ? task.works : [];
  lines.push("基础任务 " + (task.completedCount || 0) + "/" + (task.count || works.length));
  let doneBasic = 0;
  for (const row of works) {
    if (row.completed) continue;
    const ok = await doWork(auth, row.work, task.id, false, lines);
    if (ok) doneBasic++;
    await sleep(CFG.wait);
  }
  if (doneBasic) lines.push("基础评分完成 " + doneBasic + " 首");

  // 3) 额外任务
  let doneExtra = 0;
  if (CFG.extra > 0) {
    const extra = await apiGet(auth, HOST + "/api/music/partner/extra/wait/evaluate/work/list");
    const rows = Array.isArray(extra.data) ? extra.data : [];
    for (const row of rows) {
      if (doneExtra >= CFG.extra) break;
      if (row.completed) continue;
      const ok = await doWork(auth, row.work, task.id, true, lines);
      if (ok) doneExtra++;
      await sleep(CFG.wait);
    }
    lines.push("额外评分完成 " + doneExtra + " 首");
  }

  return { ok: true, lines };
}

/* 单首：听歌上报 → 评分(带评论) */
async function doWork(auth, work, taskId, isExtra, lines) {
  if (!work || !work.id) return false;
  try {
    await weapiPost(auth, HOST + "/weapi/partner/resource/interact/report", {
      workId: work.id, resourceId: work.resourceId || "", bizResourceId: "", interactType: "PLAY_END",
    });
  } catch (e) { console.log("listen report: " + e); }
  await sleep(2);
  const comment = nextComment(); // 每次打分必带评论留言
  const tagSuffix = CFG.score <= 2 ? ["A-1", "B-1", "C-1", "D-1", "D-2"]
                                     : ["A-1", "A-2", "B-1", "C-1", "D-1", "D-2", "E-1", "E-2"];
  const payload = {
    taskId, workId: work.id, score: String(CFG.score),
    tags: tagSuffix.map((t) => CFG.score + "-" + t).join(","),
    customTags: "[]",
    comment, syncYunCircle: "true", syncComment: "true",
    source: "mp-music-partner",
    // 额外评分：1=歌词 2=旋律 3=演唱
    extraScore: JSON.stringify({ "1": CFG.score, "2": CFG.score, "3": CFG.score }),
  };
  if (isExtra) payload.extraResource = "true";
  const r = await weapiPost(auth, HOST + "/weapi/music/partner/work/evaluate", payload);
  const accepted = r.code === 200 && r.data && r.data.evaluateRes === true;
  lines.push((accepted ? "✓ " : "✗ ") + (work.name || work.id) + " " + CFG.score + "星" +
             (comment ? "+评论" : "") + (accepted ? "" : " code=" + r.code + " " + (r.message || r.msg || "")));
  if (r.code === 8821) throw new Error("需要行为验证码(8821)，已停止");
  return accepted;
}


/* App 捕获的 Cookie 常缺 __csrf，weapi 会因此失败；先访问网页版补齐 */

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


function httpRaw(opts) {
  return new Promise((resolve, reject) => {
    $httpClient[opts.method || "get"](opts, (err, resp, body) => {
      if (err) return reject(new Error(String(err)));
      resolve({ resp, body });
    });
  });
}
async function uploadPic(auth, picUrl, lines) {
  const img = await httpRaw({ url: picUrl, "binary-body": true, timeout: 20 });
  const bytes = img.body;
  lines.push("配图下载 " + (bytes && bytes.length ? bytes.length + "字节" : "无数据"));
  const alloc = await weapiPost(auth, "https://music.163.com/weapi/nos/token/alloc",
    { bucket: "yyimgs", ext: "jpg", filename: "cover.jpg", local: false, nos_product: 0, type: "image" });
  const r = alloc.result || alloc.data || {};
  lines.push("配图凭证 " + (alloc.code === 200 ? "成功" : "code=" + alloc.code) + " docId=" + (r.docId || "-"));
  if (!r.token || !r.objectKey) return null;
  const up = await httpRaw({ method: "post",
    url: "https://nosup-hz1.127.net/yyimgs/" + r.objectKey + "?offset=0&complete=true&version=1.0",
    headers: { "x-nos-token": r.token, "Content-Type": "image/jpeg" },
    body: bytes, "binary-body": true, timeout: 30 });
  lines.push("配图上传 status=" + (up.resp && up.resp.status));
  const raw = await httpRaw({ url: "https://music.163.com/upload/event/img/v1?imgId=" + r.docId,
    headers: { "Cookie": auth.cookie, "Referer": "https://music.163.com/" }, timeout: 20 });
  let info = null;
  try { info = JSON.parse(raw.body); } catch (e) {}
  lines.push("配图信息 " + (info && info.code === 200 ? "成功" : "code=" + (info && info.code)) +
             " " + String(raw.body).slice(0, 120));
  return info && (info.picInfo || info.data) || null;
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
          // 把 __csrf 追加到完整 Cookie 上，不要丢掉 App 的设备标识字段
          if (auth.cookie.indexOf("__csrf=") < 0) auth.cookie += "; __csrf=" + csrf;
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
