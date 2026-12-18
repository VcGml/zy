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
    const pic = NOTE_IMG_B64;
    lines.push("固定配图 婚纱图");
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
    lines.push("笔记配图确认 " + JSON.stringify((ev.event && ev.event.pics) || []).slice(0, 160));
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


  // 1.6) 黑胶乐签/会员签到（合并为一项，避免重复签到）
  try {
    const vip = await weapiPost(auth, "https://music.163.com/weapi/music-vip-membership/client/vip/info", {});
    const prize = await eapiPost(auth, "/api/vipnewcenter/app/level/user/checkin/month-prize/list", {});
    const ok = (vip && vip.code) === 200 || (prize && prize.code) === 200;
    lines.push("黑胶乐签/会员 " + (ok ? "已签到" : "code=" + (vip && vip.code)));
  } catch (e) { lines.push("黑胶乐签/会员 失败 " + e.message); }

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
const NOTE_IMG_B64 = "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";
function b64Bytes(b64) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const out = [];
  let buf = 0, bits = 0;
  for (const c of b64) {
    const v = chars.indexOf(c);
    if (v < 0) continue;
    buf = (buf << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
  }
  return new Uint8Array(out);
}
async function uploadPic(auth, picUrl, lines) {
  const bytes = picUrl.length > 500 ? b64Bytes(picUrl)
    : (await httpRaw({ url: picUrl, "binary-body": true, timeout: 20 })).body;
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
  // 生成 picInfo 走 eapi，参数是 imgid + format（不是 GET ?imgId=）
  const info = await eapiPost(auth, "/api/upload/event/img/v1",
    { imgid: String(r.docId), format: "jpeg" });
  const pi = info && info.picInfo;
  lines.push("配图信息 " + (info && info.code === 200 && pi ? "成功" : "code=" + (info && info.code)) +
             (pi ? " originId=" + pi.originId : " " + JSON.stringify(info).slice(0, 120)));
  if (!pi) return null;
  // pics 只带服务端认的四个字段
  return { originId: pi.originId, squareId: pi.squareId,
           rectangleId: pi.rectangleId, format: "jpeg" };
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
