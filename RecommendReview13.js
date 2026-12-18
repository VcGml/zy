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
    const cr = await eapiPost(auth, "/api/resource/comments/add", payload);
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

async function runTest() {
  const auth = getAuth();
  if (!auth.u) return ["还没有 Cookie，开启 MITM 后打开一次网易云 App"];
  const lines = [];
  try { const cap = JSON.parse($persistentStore.read("RECOMMEND_CAPTURED") || "[]"); if (cap.length) lines.push("已捕获评论接口：" + cap.join("；")); } catch (e) {}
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
  const u = String($request.url || "");
  if (/comment/i.test(u) && !/preload|permission|calendar/i.test(u)) {
    const path = ($request.method || "") + " " + u.split("?")[0];
    try {
      const old = JSON.parse($persistentStore.read("RECOMMEND_CAPTURED") || "[]");
      if (old.indexOf(path) < 0) { old.push(path); $persistentStore.write(JSON.stringify(old.slice(-20)), "RECOMMEND_CAPTURED"); }
    } catch (e) {}
    if (typeof $notification !== "undefined")
      $notification.post("捕获评论接口", path, "截图发给维'");
  }
  captureFromRequest();
} else {
  const cap = JSON.parse($persistentStore.read("RECOMMEND_CAPTURED") || "[]");
  const text = cap.length ? cap.join("\n") : "暂无捕获，先去 App 人工发一条乐评";
  if (typeof $notification !== "undefined") $notification.post("已捕获评论接口", cap.length + " 条", text);
  $done({ title: "已捕获评论接口", content: text, icon: "list.bullet", "icon-color": "#007AFF" });
  if (false) runTest().then((lines) => {
    const text = lines.join("\n");
    console.log("[推荐乐评测试] " + text);
    if (typeof $notification !== "undefined") $notification.post("歌曲推荐乐评测试", "完成", text);
    $done({ title: "推荐乐评测试", content: text, icon: "checkmark.circle", "icon-color": "#34C759" });
  }).catch((e) => $done({ title: "推荐乐评测试", content: "异常: " + e.message, icon: "exclamationmark.triangle", "icon-color": "#FF9500" }));
}
