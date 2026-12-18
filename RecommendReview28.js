/* 歌曲推荐乐评测试脚本：只从合伙人歌曲推荐列表选3首发乐评，间隔17秒 */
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
    // 推荐页要求聆听13秒后才可推荐：先上报播放结束
    try {
      await weapiPost(auth, HOST + "/weapi/partner/resource/interact/report", {
        workId: work.id || "", resourceId: work.resourceId || "", bizResourceId: "", interactType: "PLAY_END",
      });
    } catch (e) {}
    await sleep(2);
    const content = nextReview();
    // App 人工评论走 eapi 通道；weapi 网页通道会被风控 code=250
    const payload = { threadId: "R_SO_4_" + work.resourceId, content };
    const checkToken = cookieVal(auth.cookie, "WM_NIKE");
    if (checkToken) payload.checkToken = checkToken;
    const cr = await xeapiPost(auth, "/api/v1/resource/comments/add", payload);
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
const CFG = { wait: 17 };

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

async function getRecommendWorks(auth, lines) {
  // 歌曲推荐在 daily/task/get 的 recResources 字段；works 是歌曲评定/打分歌曲，不能混
  try {
    const r = await apiGet(auth, HOST + "/api/music/partner/daily/task/get");
    if (r.code === 200 && r.data && Array.isArray(r.data.recResources))
      return extractWorks(r.data.recResources);
  } catch (e) { lines.push("推荐列表失败 " + e.message); }
  return [];
}
function extractWorks(data) {
  const out = [];
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { v.forEach(walk); return; }
    const work = v.work || v;
    const rid = work.resourceId || work.songId || (work.song && work.song.id);
    const name = work.name || (work.song && work.song.name);
    if (rid && name) out.push({ resourceId: rid, name: name, id: work.id || v.id || "" });
    Object.values(v).forEach(walk);
  };
  walk(data);
  return out;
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
      headers: Object.assign({}, (() => { try { return JSON.parse($persistentStore.read("PARTNER_APP_HEADERS") || "{}"); } catch (e) { return {}; } })(), { "Content-Type": "application/x-www-form-urlencoded", "Cookie": auth.cookie,
                 "User-Agent": ($persistentStore.read("PARTNER_APP_UA") || "NeteaseMusic/9.1.65 (iPhone; iOS 18.0; Scale/3.00)"), "Referer": "https://music.163.com/" }),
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
      headers: Object.assign({}, (() => { try { return JSON.parse($persistentStore.read("PARTNER_APP_HEADERS") || "{}"); } catch (e) { return {}; } })(), { "Content-Type": "application/x-www-form-urlencoded", "Cookie": auth.cookie,
                 "Referer": url.indexOf("interface.music") >= 0 ? "https://mp.music.163.com/" : "https://music.163.com/",
                 "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36" }),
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
  const Nk = key.length / 4, Nr = Nk + 6;
  const w = key.slice();
  const rcon = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];
  for (let i = Nk; i < 4 * (Nr + 1); i++) {
    let t = w.slice((i - 1) * 4, i * 4);
    if (i % Nk === 0) t = [AES_SBOX[t[1]] ^ rcon[i / Nk - 1], AES_SBOX[t[2]], AES_SBOX[t[3]], AES_SBOX[t[0]]];
    else if (Nk > 6 && i % Nk === 4) t = t.map((b) => AES_SBOX[b]);
    for (let j = 0; j < 4; j++) w.push(w[(i - Nk) * 4 + j] ^ t[j]);
  }
  return w;
}

function aesEncryptBlock(block, roundKeys) {
  const s = block.slice();
  const addRound = (r) => { for (let i = 0; i < 16; i++) s[i] ^= roundKeys[r * 16 + i]; };
  const xtime = (a) => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
  const nr = roundKeys.length / 16 - 1;
  addRound(0);
  for (let round = 1; round <= nr; round++) {
    for (let i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]];
    // ShiftRows（列优先布局 s[col*4+row]）
    const t = s.slice();
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 4; col++)
        s[col * 4 + row] = t[((col + row) % 4) * 4 + row];
    if (round < nr) {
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

/* ---------------- xeapi（App 新加密通道） ---------------- */
const XEAPI_STATIC_KEY = [0xab,0x1d,0x5a,0x43,0x0f,0x6b,0xb0,0x4a,0x3f,0x01,0xe8,0x1d,0xdd,0x72,0xbd,0x91,0x6d,0x5c,0xe5,0x91,0x24,0x8a,0xc1,0x28,0x71,0x48,0x06,0xd7,0xf8,0xfb,0x1b,0x84];
const XEAPI_SIGN_KEY = "mUHCwVNWJbunMqAHf5MImuirT6plvs6VSFW62MGHstFQxhBGdEoIhLItH3djc4+FB/OKty3+lL2rGeoFBpVe5g==";
function randBytes(n) { const o = []; for (let i = 0; i < n; i++) o.push(Math.floor(Math.random() * 256)); return o; }
function bytesToUtf8(bytes) {
  let s = ""; for (let i = 0; i < bytes.length;) {
    const b = bytes[i];
    if (b < 0x80) { s += String.fromCharCode(b); i++; }
    else if (b < 0xe0) { s += String.fromCharCode(((b & 31) << 6) | (bytes[i+1] & 63)); i += 2; }
    else if (b < 0xf0) { s += String.fromCharCode(((b & 15) << 12) | ((bytes[i+1] & 63) << 6) | (bytes[i+2] & 63)); i += 3; }
    else { let c = ((b & 7) << 18) | ((bytes[i+1] & 63) << 12) | ((bytes[i+2] & 63) << 6) | (bytes[i+3] & 63); c -= 0x10000; s += String.fromCharCode(0xd800 + (c >> 10), 0xdc00 + (c & 1023)); i += 4; }
  } return s;
}
const AES_INV_SBOX = (() => { const inv = new Array(256); for (let i = 0; i < 256; i++) inv[AES_SBOX[i]] = i; return inv; })();
function aesDecryptBlock(block, roundKeys) {
  const nr = roundKeys.length / 16 - 1;
  const s = block.slice();
  const addRound = (r) => { for (let i = 0; i < 16; i++) s[i] ^= roundKeys[r * 16 + i]; };
  const mul = (a, b) => { let r = 0; while (b) { if (b & 1) r ^= a; a = ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff; b >>= 1; } return r; };
  addRound(nr);
  for (let round = nr - 1; round >= 0; round--) {
    const t = s.slice();
    for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++)
      s[col * 4 + row] = t[(((col - row) % 4 + 4) % 4) * 4 + row];
    for (let i = 0; i < 16; i++) s[i] = AES_INV_SBOX[s[i]];
    addRound(round);
    if (round > 0) for (let col = 0; col < 4; col++) {
      const a = s.slice(col * 4, col * 4 + 4);
      s[col*4+0] = mul(a[0],14) ^ mul(a[1],11) ^ mul(a[2],13) ^ mul(a[3],9);
      s[col*4+1] = mul(a[0],9) ^ mul(a[1],14) ^ mul(a[2],11) ^ mul(a[3],13);
      s[col*4+2] = mul(a[0],13) ^ mul(a[1],9) ^ mul(a[2],14) ^ mul(a[3],11);
      s[col*4+3] = mul(a[0],11) ^ mul(a[1],13) ^ mul(a[2],9) ^ mul(a[3],14);
    }
  }
  return s;
}
function aesEcbDecrypt(dataBytes, keyBytes) {
  const rk = aesKeyExpand(keyBytes); const out = [];
  for (let i = 0; i + 16 <= dataBytes.length; i += 16)
    out.push.apply(out, aesDecryptBlock(dataBytes.slice(i, i + 16), rk));
  const pad = out[out.length - 1];
  if (pad > 0 && pad <= 16) out.length -= pad;
  return out;
}
function sha256(bytes) {
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  let h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const msg = bytes.slice(); const bitLen = bytes.length * 8;
  msg.push(0x80); while (msg.length % 64 !== 56) msg.push(0);
  for (let i = 7; i >= 0; i--) msg.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 255);
  const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;
  for (let off = 0; off < msg.length; off += 64) {
    const w = [];
    for (let i = 0; i < 16; i++) w.push(((msg[off+i*4] << 24) | (msg[off+i*4+1] << 16) | (msg[off+i*4+2] << 8) | msg[off+i*4+3]) >>> 0);
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i-15],7) ^ rotr(w[i-15],18) ^ (w[i-15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i-2],17) ^ rotr(w[i-2],19) ^ (w[i-2] >>> 10)) >>> 0;
      w.push((w[i-16] + s0 + w[i-7] + s1) >>> 0);
    }
    let [a,b,c,d,e,f,g,hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e,6) ^ rotr(e,11) ^ rotr(e,25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = (rotr(a,2) ^ rotr(a,13) ^ rotr(a,22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h = h.map((v, i) => (v + [a,b,c,d,e,f,g,hh][i]) >>> 0);
  }
  const out = []; h.forEach((v) => out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255));
  return out;
}
function hmacSha256(key, msg) {
  let k = key.slice(); if (k.length > 64) k = sha256(k);
  while (k.length < 64) k.push(0);
  return sha256(k.map((b) => b ^ 0x5c).concat(sha256(k.map((b) => b ^ 0x36).concat(msg))));
}
function x25519(scalar, uBytes) {
  const p = (1n << 255n) - 19n;
  const le = (bs) => { let v = 0n; for (let i = bs.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(bs[i]); return v; };
  const k = scalar.slice(); k[0] &= 248; k[31] &= 127; k[31] |= 64;
  const n = le(k); const x1 = le(uBytes) & ((1n << 255n) - 1n);
  let x2 = 1n, z2 = 0n, x3 = x1, z3 = 1n, swap = 0n;
  const mod = (v) => ((v % p) + p) % p;
  const inv = (v) => { let r = 1n, e = p - 2n, b = mod(v); while (e) { if (e & 1n) r = mod(r * b); b = mod(b * b); e >>= 1n; } return r; };
  for (let t = 254; t >= 0; t--) {
    const kt = (n >> BigInt(t)) & 1n; swap ^= kt;
    if (swap) { [x2, x3] = [x3, x2]; [z2, z3] = [z3, z2]; }
    swap = kt;
    const A = mod(x2 + z2), AA = mod(A * A), B = mod(x2 - z2), BB = mod(B * B);
    const E = mod(AA - BB), C = mod(x3 + z3), D = mod(x3 - z3);
    const DA = mod(D * A), CB = mod(C * B);
    x3 = mod((DA + CB) * (DA + CB)); z3 = mod(x1 * mod((DA - CB) * (DA - CB)));
    x2 = mod(AA * BB); z2 = mod(E * mod(AA + 121665n * E));
  }
  if (swap) { [x2, x3] = [x3, x2]; [z2, z3] = [z3, z2]; }
  const res = mod(x2 * inv(z2)); const out = [];
  for (let i = 0; i < 32; i++) out.push(Number((res >> BigInt(i * 8)) & 255n));
  return out;
}
function aesGcmEncrypt(key, iv, plain) {
  const rk = aesKeyExpand(key);
  const H = aesEncryptBlock(new Array(16).fill(0), rk);
  const gmul = (x, y) => {
    const z = new Array(16).fill(0); const v = y.slice();
    for (let i = 0; i < 16; i++) for (let j = 7; j >= 0; j--) {
      if ((x[i] >> j) & 1) for (let m = 0; m < 16; m++) z[m] ^= v[m];
      const lsb = v[15] & 1;
      for (let m = 15; m > 0; m--) v[m] = ((v[m] >> 1) | ((v[m-1] & 1) << 7)) & 255;
      v[0] >>= 1; if (lsb) v[0] ^= 0xe1;
    } return z;
  };
  const J0 = iv.concat([0,0,0,1]);
  const inc = (ctr) => { const c = ctr.slice(); let v = ((c[12] << 24) | (c[13] << 16) | (c[14] << 8) | c[15]) >>> 0; v = (v + 1) >>> 0; c[12] = v >>> 24; c[13] = (v >>> 16) & 255; c[14] = (v >>> 8) & 255; c[15] = v & 255; return c; };
  const cipher = []; let ctr = J0;
  for (let i = 0; i < plain.length; i += 16) {
    ctr = inc(ctr); const ks = aesEncryptBlock(ctr, rk);
    for (let j = 0; j < 16 && i + j < plain.length; j++) cipher.push(plain[i+j] ^ ks[j]);
  }
  let s = new Array(16).fill(0);
  for (let i = 0; i < cipher.length; i += 16) {
    const blk = cipher.slice(i, i + 16); while (blk.length < 16) blk.push(0);
    s = gmul(s.map((b, m) => b ^ blk[m]), H);
  }
  const lenBlk = new Array(16).fill(0);
  const bits = cipher.length * 8;
  lenBlk[12] = (bits >>> 24) & 255; lenBlk[13] = (bits >>> 16) & 255; lenBlk[14] = (bits >>> 8) & 255; lenBlk[15] = bits & 255;
  s = gmul(s.map((b, m) => b ^ lenBlk[m]), H);
  const tagKs = aesEncryptBlock(J0, rk);
  const tag = s.map((b, m) => b ^ tagKs[m]);
  return cipher.concat(tag);
}
function xeapiSign(timestamp, nonce) {
  return base64Encode(hmacSha256(utf8Bytes(XEAPI_SIGN_KEY), utf8Bytes(timestamp + nonce)));
}
function bodyBytes(body) {
  if (!body) return [];
  if (typeof body === "string") { const o = []; for (let i = 0; i < body.length; i++) o.push(body.charCodeAt(i) & 255); return o; }
  if (body instanceof ArrayBuffer) return Array.from(new Uint8Array(body));
  if (ArrayBuffer.isView(body)) return Array.from(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
  return Array.from(body);
}
async function xeapiPublicKey(auth) {
  try {
    const cached = JSON.parse($persistentStore.read("PARTNER_XEAPI_KEY") || "null");
    if (cached && cached.publicKey && cached.version && cached.sk && (!cached.nextUpdateTime || Date.now() < cached.nextUpdateTime)) return cached;
  } catch (e) {}
  const nonce = Array.from({length:16}, () => Math.floor(Math.random()*10)).join("");
  const timestamp = String(Date.now());
  const headers = (() => { try { return JSON.parse($persistentStore.read("PARTNER_APP_HEADERS") || "{}"); } catch (e) { return {}; } })();
  const deviceId = cookieVal(auth.cookie, "deviceId") || headers["x-deviceid"] || "";
  const payload = { appVersion: "9.6.43", currentKeyVersion: "", deviceId, e_r: true, header: "{}", nonce, os: "android", requestType: "active", signature: xeapiSign(timestamp, nonce), timestamp, t1: "", t2: "", uid: "" };
  const route = "/api/gorilla/anti/crawler/security/key/get";
  const text = JSON.stringify(payload);
  const digest = md5("nobody" + route + "use" + text + "md5forencrypt");
  const data = route + "-36cd479b6b5-" + text + "-36cd479b6b5-" + digest;
  const params = bytesToHex(aesEcbEncrypt(utf8Bytes(data), utf8Bytes("e82ckenh8dichen8"))).toUpperCase();
  const r = await httpRaw({ method: "post", url: "https://interface.music.163.com/eapi/gorilla/anti/crawler/security/key/get",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Cookie": auth.cookie, "Referer": "https://music.163.com", "x-aeapi": "true",
      "User-Agent": $persistentStore.read("PARTNER_APP_UA") || "NeteaseMusic 9.6.43/7886 (iPhone; iOS 27.2.1; zh-Hans_JP)" },
    body: "params=" + params, timeout: 20, "binary-mode": true });
  let plain = aesEcbDecrypt(bodyBytes(r.body), utf8Bytes("e82ckenh8dichen8"));
  if (plain[0] === 0x1f && plain[1] === 0x8b) plain = gunzip(plain);
  const reply = JSON.parse(bytesToUtf8(plain));
  const encData = reply.data && (reply.data.encryptedData || reply.data.encrypted_data || reply.encryptedData);
  if (!encData) throw new Error("公钥字段 " + JSON.stringify(reply).slice(0, 300));
  const state = JSON.parse(bytesToUtf8(aesEcbDecrypt(Array.from(b64Bytes(encData)), XEAPI_STATIC_KEY)));
  if (!state.sk) { try { const old = JSON.parse($persistentStore.read("PARTNER_XEAPI_KEY") || "{}"); state.sk = old.sk || ""; } catch (e) {} }
  $persistentStore.write(JSON.stringify(state), "PARTNER_XEAPI_KEY");
  return state;
}
async function xeapiPost(auth, apiPath, form) {
  const pk = await xeapiPublicKey(auth);
  const bodyStr = Object.keys(form).map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(form[k])).join("&");
  const envelope = JSON.stringify({ body: base64Encode(utf8Bytes(bodyStr)), queryString: "e_r=true" });
  const inner = aesEcbEncrypt(utf8Bytes(envelope), XEAPI_STATIC_KEY);
  const random = randBytes(16);
  const xored = inner.map((b, i) => b ^ random[i & 15]);
  const b64 = base64Encode(xored);
  const rot = (random[0] & 15) % b64.length;
  const mid = random.concat(utf8Bytes(b64.slice(rot) + b64.slice(0, rot)));
  const dynKey = randBytes(16);
  const B = base64Encode(aesEcbEncrypt(mid, dynKey));
  const priv = randBytes(32);
  const ephPub = x25519(priv, [9].concat(new Array(31).fill(0)));
  const shared = x25519(priv, Array.from(b64Bytes(pk.publicKey)));
  const prk = hmacSha256(new Array(32).fill(0), shared);
  const aesKey = hmacSha256(prk, ephPub.concat([1])).slice(0, 16);
  const iv = randBytes(12);
  const sPlain = utf8Bytes(base64Encode(dynKey) + "|iOS|" + pk.sk);
  const S = base64Encode(ephPub.concat(iv, aesGcmEncrypt(aesKey, iv, sPlain)));
  const R = base64Encode(aesEcbEncrypt(utf8Bytes(pk.version + "|"), XEAPI_STATIC_KEY));
  const headers = (() => { try { return JSON.parse($persistentStore.read("PARTNER_APP_HEADERS") || "{}"); } catch (e) { return {}; } })();
  headers["Content-Type"] = "application/x-www-form-urlencoded;charset=utf-8";
  headers["x-os"] = "iOS"; headers["X-Client-Enc-State"] = "ENCRYPTED"; headers["x-aeapi"] = "true";
  headers["Cookie"] = auth.cookie;
  delete headers["content-length"]; delete headers["Content-Length"];
  const r = await httpRaw({ method: "post", url: "https://interface3.music.163.com/xeapi" + apiPath.replace(/^\/api/, ""),
    headers, body: "B=" + encodeURIComponent(B) + "&S=" + encodeURIComponent(S) + "&R=" + encodeURIComponent(R),
    timeout: 20, "binary-mode": true });
  let bytes = bodyBytes(r.body);
  if (!bytes.length) throw new Error("xeapi空响应 ver=" + pk.version + " sklen=" + String(pk.sk||"").length + " status=" + (r.resp && r.resp.status) + " 头=" + Object.keys((r.resp && r.resp.headers) || {}).join(","));
  try { return JSON.parse(bytesToUtf8(bytes)); } catch (e) {}
  let plain = aesEcbDecrypt(bytes, utf8Bytes("e82ckenh8dichen8"));
  if (plain[0] === 0x1f && plain[1] === 0x8b) plain = gunzip(plain);
  return JSON.parse(bytesToUtf8(plain));
}

function gunzip(bytes) {
  let pos = 10;
  const flg = bytes[3];
  if (flg & 4) { const xlen = bytes[pos] | (bytes[pos+1] << 8); pos += 2 + xlen; }
  if (flg & 8) { while (bytes[pos++]) {} }
  if (flg & 16) { while (bytes[pos++]) {} }
  if (flg & 2) pos += 2;
  return inflate(bytes.slice(pos, bytes.length - 8));
}
function inflate(data) {
  let bitPos = 0;
  const getBits = (n) => { let v = 0; for (let i = 0; i < n; i++) { v |= ((data[bitPos >> 3] >> (bitPos & 7)) & 1) << i; bitPos++; } return v; };
  const buildHuff = (lengths) => {
    const maxBits = Math.max.apply(null, lengths);
    const blCount = new Array(maxBits + 1).fill(0);
    lengths.forEach((l) => { if (l) blCount[l]++; });
    const nextCode = new Array(maxBits + 1).fill(0); let code = 0;
    for (let bits = 1; bits <= maxBits; bits++) { code = (code + blCount[bits-1]) << 1; nextCode[bits] = code; }
    const map = {};
    lengths.forEach((l, sym) => { if (l) { map[l + ":" + nextCode[l]] = sym; nextCode[l]++; } });
    return { map, maxBits };
  };
  const decode = (huff) => { let code = 0; for (let len = 1; len <= huff.maxBits; len++) { code = (code << 1) | getBits(1); const sym = huff.map[len + ":" + code]; if (sym !== undefined) return sym; } throw new Error("inflate huffman"); };
  const LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  const LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  const DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
  const DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  const out = [];
  let final = 0;
  while (!final) {
    final = getBits(1); const type = getBits(2);
    if (type === 0) {
      bitPos = (bitPos + 7) & ~7;
      const len = data[bitPos >> 3] | (data[(bitPos >> 3) + 1] << 8); bitPos += 32;
      for (let i = 0; i < len; i++) { out.push(data[bitPos >> 3]); bitPos += 8; }
      continue;
    }
    let litHuff, distHuff;
    if (type === 1) {
      const litLen = []; for (let i = 0; i < 288; i++) litLen.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
      litHuff = buildHuff(litLen); distHuff = buildHuff(new Array(32).fill(5));
    } else {
      const hlit = getBits(5) + 257, hdist = getBits(5) + 1, hclen = getBits(4) + 4;
      const order = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
      const codeLen = new Array(19).fill(0);
      for (let i = 0; i < hclen; i++) codeLen[order[i]] = getBits(3);
      const codeHuff = buildHuff(codeLen);
      const lengths = [];
      while (lengths.length < hlit + hdist) {
        const sym = decode(codeHuff);
        if (sym < 16) lengths.push(sym);
        else if (sym === 16) { const prev = lengths[lengths.length - 1]; const rep = 3 + getBits(2); for (let i = 0; i < rep; i++) lengths.push(prev); }
        else if (sym === 17) { const rep = 3 + getBits(3); for (let i = 0; i < rep; i++) lengths.push(0); }
        else { const rep = 11 + getBits(7); for (let i = 0; i < rep; i++) lengths.push(0); }
      }
      litHuff = buildHuff(lengths.slice(0, hlit)); distHuff = buildHuff(lengths.slice(hlit));
    }
    while (true) {
      const sym = decode(litHuff);
      if (sym < 256) out.push(sym);
      else if (sym === 256) break;
      else {
        const li = sym - 257;
        const len = LEN_BASE[li] + getBits(LEN_EXTRA[li]);
        const dsym = decode(distHuff);
        const dist = DIST_BASE[dsym] + getBits(DIST_EXTRA[dsym]);
        for (let i = 0; i < len; i++) out.push(out[out.length - dist]);
      }
    }
  }
  return out;
}

async function runTest() {
  const auth = getAuth();
  if (!auth.u) return ["还没有 Cookie，开启 MITM 后打开一次网易云 App"];
  const lines = [];
  await ensureCsrf(auth, lines);
  const works = await getRecommendWorks(auth, lines);
  const seen = new Set();
  const candidates = works.filter((w) => w && w.resourceId && !seen.has(w.resourceId) && seen.add(w.resourceId));
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  lines.push("歌曲推荐列表 " + candidates.length + " 首：" + candidates.map((w) => w.name).join("、"));
  for (const work of candidates.slice(0, 3)) {
    const line = "乐评 " + (work.name || work.resourceId) + await publishReview(auth, work);
    lines.push(line); console.log("[推荐乐评测试] " + line);
    await sleep(17);
  }
  return lines;
}
if (typeof $request !== "undefined" && $request && $request.headers) {
  const _u = String($request.url || "");
  if (_u.indexOf("comments/add") >= 0) {
    const h = $request.headers || {};
    const names = Object.keys(h).join(",");
    let ua = ""; Object.keys(h).forEach((k) => { if (k.toLowerCase() === "user-agent") ua = h[k]; });
    $persistentStore.write(ua, "PARTNER_APP_UA");
    const keep = {}; Object.keys(h).forEach((k) => { const lk = k.toLowerCase(); if (lk !== "cookie" && lk !== "content-length" && lk !== "content-encoding") keep[k] = h[k]; });
    $persistentStore.write(JSON.stringify(keep), "PARTNER_APP_HEADERS");
    const _b = String($request.body || "");
    const _lens = _b.split("&").map((p) => { const i = p.indexOf("="); return p.slice(0, i) + ":" + (p.length - i - 1); }).join(" ");
    if (typeof $notification !== "undefined") $notification.post("捕获发表请求头", names, "字段长度 " + _lens);
  }
  captureFromRequest();
} else {
  runTest().then((lines) => {
    const text = lines.join("\n");
    console.log("[推荐乐评测试] " + text);
    if (typeof $notification !== "undefined") $notification.post("歌曲推荐乐评测试", "完成", text);
    $done({ title: "推荐乐评测试", content: text, icon: "checkmark.circle", "icon-color": "#34C759" });
  }).catch((e) => $done({ title: "推荐乐评测试", content: "异常: " + e.message, icon: "exclamationmark.triangle", "icon-color": "#FF9500" }));
}
