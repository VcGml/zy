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

/* 乐评：与评分留言分开，单独发到歌曲评论区，篇幅更长 */
function nextReview() {
  const a = COMMENT_OPEN[Math.floor(Math.random()*COMMENT_OPEN.length)];
  const b = COMMENT_MID[Math.floor(Math.random()*COMMENT_MID.length)];
  const c = COMMENT_MID[Math.floor(Math.random()*COMMENT_MID.length)];
  const d = COMMENT_END[Math.floor(Math.random()*COMMENT_END.length)];
  return "认真听完这首歌，" + a + "，" + b + "。尤其是副歌部分，" + c +
         "，整首歌的情绪推进很完整，听完之后还会在脑子里回响，" + d;
}
function cookieVal(cookie, name) {
  const m = String(cookie || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"));
  return m ? m[1] : "";
}
const KEY_SONG_COMMENTED = "PARTNER_SONG_COMMENTED_V1";
function songCommentedId(id) {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10) + ":" + id;
}
function songCommentedList() {
  try { return JSON.parse($persistentStore.read(KEY_SONG_COMMENTED) || "[]"); } catch (e) { return []; }
}
async function publishReview(auth, work) {
  if (!work || !work.resourceId) return " 乐评失败 无歌曲ID";
  if (songCommentedList().indexOf(songCommentedId(work.resourceId)) >= 0) return " 乐评已发过";
  try {
    const content = nextReview();
    const cr = await weapiPost(auth, "https://music.163.com/weapi/resource/comments/add", {
      threadId: "R_SO_4_" + work.resourceId, content,
    });
    if (cr.code === 8821) throw new Error("乐评需要行为验证码(8821)，已停止");
    if (cr.code === 200) {
      const cid = cr.comment && (cr.comment.commentId || cr.comment.id);
      await sleep(2);
      let visible = false;
      try {
        const lr = await eapiPost(auth, "/api/v1/resource/comments/R_SO_4_" + work.resourceId, {
          rid: String(work.resourceId), offset: "0", total: "true", limit: "20", beforeTime: "0",
        });
        const arr = [].concat(lr.comments || [], lr.hotComments || []);
        visible = arr.some((c) => c && (c.content === content || (cid && String(c.commentId) === String(cid))));
      } catch (e) {}
      if (!visible) return " 乐评未落区 code=200 id=" + (cid || "无");
      const list = songCommentedList();
      list.push(songCommentedId(work.resourceId));
      $persistentStore.write(JSON.stringify(list.slice(-200)), KEY_SONG_COMMENTED);
      return " 乐评已发 id=" + (cid || "无");
    }
    return " 乐评失败 code=" + cr.code + " " + (cr.message || cr.msg || "");
  } catch (e) {
    if (String(e.message || e).indexOf("8821") >= 0) throw e;
    return " 乐评失败 " + e.message;
  }
}

const isPanel = typeof $argument === "string" && ($argument.indexOf("panel") >= 0 || $argument.indexOf("manual") >= 0);
const CFG = parseCfg(typeof $argument === "string" ? $argument : "");

function parseCfg(arg) {
  const get = (k, d) => { const m = arg.match(new RegExp(k + "=([0-9]+)")); return m ? Number(m[1]) : d; };
  return {
    score: Math.min(5, Math.max(1, get("score", 3))),
    extra: Math.min(15, Math.max(0, get("extra", 5))),
    wait: 17,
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
    const url = String($request.url || "");
    if (url.indexOf("partner") >= 0) {
      const path = url.replace(/^https:\/\/[^/]+/, "").split("?")[0];
      let list = [];
      try { list = JSON.parse($persistentStore.read("PARTNER_URLS") || "[]"); } catch (e) {}
      if (list.indexOf(path) < 0) {
        list.push(path);
        $persistentStore.write(JSON.stringify(list.slice(-30)), "PARTNER_URLS");
        if (typeof $notification !== "undefined")
          $notification.post("网易云" + TITLE, "捕获合伙人接口", path);
      }
    }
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
  try {
    const urls = JSON.parse($persistentStore.read("PARTNER_URLS") || "[]");
    if (urls.length) lines.push("已捕获接口 " + urls.join(" | "));
  } catch (e) {}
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
      }
    } catch (e) { lines.push("获取红心歌曲失败 " + e.message); }
    const pic = NOTE_IMG_B64;
    const sharePayload = { type: "song", msg: note, id: songId };
    if (pic) {
      try {
        const picInfo = await uploadPic(auth, pic, lines);
        if (picInfo) sharePayload.pics = JSON.stringify([picInfo]);
      } catch (e) {}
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


  // 1.6) 黑胶乐签打卡：先调打卡接口，再查今日打卡详情确认
  try {
    const sign = await weapiPost(auth, "https://music.163.com/weapi/vip-center-bff/task/sign", {});
    const detail = await eapiPost(auth, "/api/vipnewcenter/app/level/user/checkin/history/detail",
      { signDayTime: Date.now(), type: 1 });
    const ok = sign.code === 200 && detail.code === 200;
    lines.push("黑胶乐签/会员 " + (ok ? "已打卡" :
      "未打卡 code=" + sign.code + "/" + detail.code + " " + (sign.message || sign.msg || detail.message || detail.msg || "")));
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
  const scoredWorks = works.filter((row) => row.completed).map((row) => row.work);
  let totalScored = works.filter((row) => row.completed).length;
  for (const row of works) {
    if (totalScored >= 10 || _quotaDone) break;
    if (row.completed) continue;
    const ok = await doWork(auth, row.work, task.id, false, lines);
    if (ok) { totalScored++; scoredWorks.push(row.work); }
    await sleep(CFG.wait);
  }

  // 3) 额外任务
  let doneExtra = 0;
  if (CFG.extra > 0) {
    const extra = await apiGet(auth, HOST + "/api/music/partner/extra/wait/evaluate/work/list");
    const rows = Array.isArray(extra.data) ? extra.data : [];
    for (const row of rows) {
      if (row.completed && scoredWorks.length < 10) scoredWorks.push(row.work);
      if (doneExtra >= CFG.extra || totalScored >= 10 || _quotaDone) break;
      if (row.completed) continue;
      const ok = await doWork(auth, row.work, task.id, true, lines);
      if (ok) { doneExtra++; totalScored++; scoredWorks.push(row.work); }
      await sleep(CFG.wait);
    }
  }

  // 4) 全部打分完成后，从合伙人「歌曲推荐」里选 3 首发布乐评（非歌曲评论）
  const recommendWorks = await getRecommendWorks(auth, lines);
  const seen = new Set();
  const candidates = recommendWorks.filter((w) => w && w.resourceId && !seen.has(w.resourceId) && seen.add(w.resourceId));
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  for (const work of candidates.slice(0, 3)) {
    lines.push("乐评 " + (work.name || work.resourceId) + await publishReview(auth, work));
    await sleep(CFG.wait);
  }

  return { ok: true, lines };
}


/* 合伙人歌曲推荐列表：尝试已知接口，提取歌曲 */
async function getRecommendWorks(auth, lines) {
  const paths = [
    "/api/music/partner/recommend/work/list",
    "/api/music/partner/recommend/list",
    "/api/music/partner/daily/recommend/get",
    "/api/music/partner/recommend/task/get",
    "/api/music/partner/home/get",
  ];
  for (const path of paths) {
    try {
      const r = await apiGet(auth, HOST + path);
      const works = extractWorks(r && r.data);
      if (r.code === 200 && works.length) return works;
      lines.push("推荐列表 " + path.split("/").slice(-2).join("/") + " code=" + r.code + " 首=" + works.length);
    } catch (e) { lines.push("推荐列表失败 " + e.message); }
  }
  return [];
}
function extractWorks(data) {
  const out = [];
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { v.forEach(walk); return; }
    const work = v.work || v;
    const rid = work.resourceId || work.songId || (work.song && work.song.id);
    if (rid && (work.name || (work.song && work.song.name)))
      out.push({ resourceId: rid, name: work.name || work.song.name });
    Object.values(v).forEach(walk);
  };
  walk(data);
  return out;
}

let _quotaDone = false;
/* 单首：听歌上报 → 打分(带打分留言，与歌曲评论分开) */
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
  /* 乐评安审预检必须在评分前：跳过预检时评论不建立合伙人留言记录 */
  let antispamText = "";
  try {
    const as = await weapiPost(auth, HOST + "/weapi/music/partner/custom/content/antispam", {
      type: "comment", content: comment, taskId, workId: String(work.id),
    });
    if (as.code !== 200) antispamText = " 预检code=" + as.code;
  } catch (e) { antispamText = " 预检失败"; }
  const r = await weapiPost(auth, HOST + "/weapi/music/partner/work/evaluate", payload);
  const accepted = r.code === 200 && r.data && r.data.evaluateRes === true;
  if (r.code === 405 && String(r.message || r.msg || "").indexOf("没有更多") >= 0) _quotaDone = true;
  lines.push((accepted ? "✓ " : "✗ ") + (work.name || work.id) + " " + CFG.score + "星" +
             (accepted ? " 打分留言已同步" : "") + antispamText + (accepted ? "" : " code=" + r.code + " " + (r.message || r.msg || "")));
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
const NOTE_IMG_B64 = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAkGBwgHBgkIBwgKCgkLDRYPDQwMDRsUFRAWIB0iIiAdHx8kKDQsJCYxJx8fLT0tMTU3Ojo6Iys/RD84QzQ5Ojf/2wBDAQoKCg0MDRoPDxo3JR8lNzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzf/wAARCALPAtADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDw6iiigAooooAKKKKACiiigAooooAKKKKACiiigApaQUtABRRRQAUUUUAL0GKKKKAFFFFA5oAcBiiiloAO1AopaACiiigApR1zSUtABS9qSloABzTjg9qQCloATA9KUcUtFAB17UvHpQKKADj0FHHoKKWgBOPQUfhSgUUAGPYUYFFFACfhRx6CloxQAnHoKOPQUvQUUAJx6CjA9KKKAE/AUUppKAEIHpSYHpS0UAJgelIadSGgBpopaSgAIzSUtJQAUDpRRQAlFKaQ0AI3Sm06mnigBKSlooASiiigBKKWkoAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAoopaACiiigAooooAKUdKSloAKBRS9KACnAcc00CnUAFLRijrQAo60UUUAHaiiloAKKUUoHegBBSgUtFABRS0tACYzS4opR70AJRS0d6ADFFFFABRRRQAUUUUAFFFFABRRRQAYpKWkoAKCKWkoASkpxFJQAlFFFADTQelKaQ0AJRRRQAlFFFAB1pKWg0AJTWpxpDQA3tSUtJQAGkpaSgApKWg0AJRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFLRRQAUUUUAFFFLigAoopaACgDNGM07pQADgUtAoxQAYpaKKACloFFABS4xSgUtACYpfSjGaUCgBB1p2PWjpS4oASlxR2ooABxRRSgYoASlFFGKADFJgU7BowaAE/Ckx7U7BowfSgBuPajHtS0uDQAmKSlxRQAlFLikoAKKKKACiiigBKCM0tJQA2inEZptABSGlooAbSUtJQAUlLSUAFFFHfFACUUtJQAjDim06m9KAEpKU0UAJRRRQAlFKaSgAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigApaSloAKKKKACiilFACgd6KOtKBzQAmKUClA9aKADvS0CloAAKKKWgBKWinCgBAKXtS0oFACAUoFL9KWgBKKXFLigBKMU4UY9TQAmKKdiloATFJge9PxxRigBuKXFLijmgBuKMU7NLQAzFGKfQB70AMoxUm2l2j/IoAhI+tGB71KU+lNI9qAGUlPxSY96AG0mKdjFJQAlFLSUAGKKKKAEpCKdSUANopSKSgBDSU6kNADaKDRQAlFFFABSUtFACU1hTjSUANpKWkoASilpKACkpaKAEooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiloAKKKKACiiigAFO7UDoKBzQAq0tFLQAc54pcelFFAAeKKKMUAKKBRS0AKBS0DpilAoAAKdSUuOKACjrQKWgApcc0YpwBxQAgpQOKmtrea6mWG3iaSRjgKorr9L8JQW4WTVW82U8iCM8fjQBydlY3V7JstIHlb/AGRwPxroLTwXdMA19cxW4P8ACPmNdxbWcixCOCNbeIdEjGDVqOwVDnaCfVjmgDkYfCOlIPnmuZjj+EYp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";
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
  const alloc = await weapiPost(auth, "https://music.163.com/weapi/nos/token/alloc",
    { bucket: "yyimgs", ext: "jpg", filename: "cover.jpg", local: false, nos_product: 0, type: "image" });
  const r = alloc.result || alloc.data || {};
  if (!r.token || !r.objectKey) return null;
  const up = await httpRaw({ method: "post",
    url: "https://nosup-hz1.127.net/yyimgs/" + r.objectKey + "?offset=0&complete=true&version=1.0",
    headers: { "x-nos-token": r.token, "Content-Type": "image/jpeg" },
    body: bytes, "binary-body": true, timeout: 30 });
  // 生成 picInfo 走 eapi，参数是 imgid + format（不是 GET ?imgId=）
  const info = await eapiPost(auth, "/api/upload/event/img/v1",
    { imgid: String(r.docId), format: "jpeg" });
  const pi = info && info.picInfo;
  if (!pi) return null;
  // pics 带完整 picInfo（含 originUrl/squareUrl/rectangleUrl），只带四个 id 字段时 App 里实际不显示图
  pi.format = pi.format || "jpeg";
  return pi;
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
