/*
 * 网易云音乐人签到 for Surge
 * 流程参考 ncmm (v1.3.1) 的 musician-sign 任务：
 *   1) 检查音乐人身份  /api/nmusician/workbench/musician/role/get
 *   2) 音乐人中心签到  /api/creator/user/access
 *   3) 拉取周期/阶段任务 /api/nmusician/workbench/mission/{cycle,stage}/list
 *   4) 领取可领云豆    /api/nmusician/workbench/mission/reward/obtain/new
 * 协议：eapi（AES-128-ECB，key=e82ckenh8dichen8，内层 MD5 校验）
 *
 * 用法：
 *   - http-request 脚本：打开网易云音乐 App 时自动捕获 Cookie（需 MITM）
 *   - cron 脚本：每天自动签到并领取云豆，结果通过通知推送
 *   - 也可在脚本参数里手动填 Cookie：argument=MUSIC_U=xxxx
 */

const STORE_KEY = "NCM_MUSICIAN_COOKIE";
const UA_KEY = "NCM_MUSICIAN_UA";
const TITLE = "网易云音乐人签到";
const EAPI_KEY = "e82ckenh8dichen8";

/* ---------------- Surge 入口 ---------------- */
if (typeof $request !== "undefined" && $request && $request.headers) {
  captureCookie();
} else if (typeof $persistentStore !== "undefined") {
  main().catch((e) => {
    notify("执行失败", String(e && e.message ? e.message : e));
    done();
  });
}

function done() { if (typeof $done === "function") $done({}); }
function notify(subtitle, body) {
  console.log(`[${TITLE}] ${subtitle} ${body || ""}`);
  if (typeof $notification !== "undefined") $notification.post(TITLE, subtitle, body || "");
}

function captureCookie() {
  try {
    const headers = $request.headers || {};
    let cookie = "";
    Object.keys(headers).forEach((k) => { if (k.toLowerCase() === "cookie") cookie = headers[k]; });
    console.log(`capture check ${$request.url || ""} hasMUSIC_U=${/MUSIC_U=/.test(cookie)}`);
    if (/MUSIC_U=/.test(cookie)) {
      const old = $persistentStore.read(STORE_KEY) || "";
      const oldU = (old.match(/MUSIC_U=([^;]+)/) || [])[1] || "";
      const newU = (cookie.match(/MUSIC_U=([^;]+)/) || [])[1] || "";
      $persistentStore.write(cookie, STORE_KEY);
      const ua = headers["User-Agent"] || headers["user-agent"] || "";
      if (ua) $persistentStore.write(ua, UA_KEY);
      if (newU && newU !== oldU) notify("Cookie 已更新", "之后每天会自动签到并领取云豆");
    }
  } catch (e) { console.log("capture error: " + e); }
  done();
}

function getCookie() {
  // 脚本参数优先：argument=MUSIC_U=xxx 或完整 Cookie 串
  const arg = (typeof $argument === "string" ? $argument : "").trim();
  if (arg && /MUSIC_U=/.test(arg)) return arg;
  return ($persistentStore.read(STORE_KEY) || "").trim();
}

async function main() {
  const cookie = getCookie();
  if (!/MUSIC_U=/.test(cookie)) {
    notify("尚未获取 Cookie", "请先开启模块 MITM，打开一次网易云音乐 App，或在脚本参数里填 MUSIC_U");
    return done();
  }

  const lines = [];

  // 1) 身份检查（失败不阻断签到）
  try {
    const role = await eapi(cookie, "/api/nmusician/workbench/musician/role/get", {});
    const d = (role && role.data) || {};
    if (role.code === 200 && d.isMusician === false) {
      notify("当前账号不是音乐人", "已跳过签到");
      return done();
    }
    if (role.code === 200 && d.artistId) lines.push(`音乐人ID ${d.artistId}`);
  } catch (e) { console.log("role check: " + e); }

  // 2) 签到（登录音乐人中心）
  const sign = await api(cookie, "/api/creator/user/access", {});
  if (sign.code === 200) lines.push("签到成功");
  else if (sign.code === 301) { notify("Cookie 已失效", "请打开网易云音乐 App 重新捕获 Cookie"); return done(); }
  else lines.push(`签到失败 code=${sign.code} ${sign.message || sign.msg || ""} via=${sign._via || "eapi"}${sign._eapiCode ? " eapiCode=" + sign._eapiCode : ""}`);

  // 3) 拉任务并领取云豆
  let claimed = 0, claimFail = 0;
  const seen = {};
  for (const path of [
    "/api/nmusician/workbench/mission/cycle/list",
    "/api/nmusician/workbench/mission/stage/list",
    "/api/nmusician/workbench/mission/un/obtain/mission/list/get",
  ]) {
    let resp;
    try { resp = await api(cookie, path, {}); } catch (e) { console.log(path + ": " + e); continue; }
    const tasks = extractTasks(resp);
    for (const t of tasks) {
      const id = t.userMissionId, period = t.period;
      if (!id || period === undefined || period === null) continue;
      const key = id + ":" + period;
      if (seen[key]) continue;
      seen[key] = 1;
      if (!isClaimable(t)) continue;
      try {
        const r = await api(cookie, "/api/nmusician/workbench/mission/reward/obtain/new",
          { userMissionId: String(id), period: String(period) });
        if (r.code === 200) { claimed++; lines.push(`已领云豆：${t.name || t.title || id}${t.rewardWorth ? " +" + t.rewardWorth : ""}`); }
        else { claimFail++; console.log(`obtain ${key} code=${r.code} ${r.message || r.msg || ""}`); }
      } catch (e) { claimFail++; console.log("obtain: " + e); }
      await sleep(600);
    }
  }
  if (!claimed && !claimFail) lines.push("暂无可领取的云豆奖励");
  if (claimFail) lines.push(`${claimFail} 个奖励领取失败`);

  notify(lines[0] && lines[0].indexOf("签到成功") >= 0 ? "签到成功" : "执行完毕", lines.join("\n"));
  done();
}

function isClaimable(t) {
  if (Number(t.needToReceive) === 1) return true;
  const btn = String(t.button || "");
  if (btn.indexOf("领取") >= 0) return true;
  // 登录音乐人中心类任务，进度满格也可尝试领取
  const name = String(t.name || t.title || "");
  if ((name.indexOf("登录") >= 0 || name.indexOf("签到") >= 0) && Number(t.progressRate) >= 100) return true;
  return false;
}

function extractTasks(resp) {
  const out = [];
  (function walk(v) {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v.userMissionId !== undefined && v.period !== undefined) out.push(v);
    Object.keys(v).forEach((k) => walk(v[k]));
  })(resp && resp.data !== undefined ? resp.data : resp);
  return out;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ---------------- eapi 请求 ---------------- */
function eapi(cookie, apiPath, payload) {
  const header = {
    os: "iOS",
    appver: "9.1.65",
    osver: "18.0",
    requestId: String(Date.now()),
  };
  const musicU = (cookie.match(/MUSIC_U=([^;]+)/) || [])[1];
  if (musicU) header.MUSIC_U = musicU;
  const body = Object.assign({}, payload, { header });
  const text = JSON.stringify(body);
  const digest = md5(`nobody${apiPath}use${text}md5forencrypt`);
  const data = `${apiPath}-36cd479b6b5-${text}-36cd479b6b5-${digest}`;
  const params = bytesToHex(aesEcbEncrypt(utf8Bytes(data), utf8Bytes(EAPI_KEY))).toUpperCase();
  const ua = ($persistentStore.read(UA_KEY) || "") ||
    "NeteaseMusic/9.1.65 (iPhone; iOS 18.0; Scale/3.00)";
  return new Promise((resolve, reject) => {
    $httpClient.post({
      url: "https://interface3.music.163.com/eapi" + apiPath.replace(/^\/api/, ""),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Cookie": cookie,
        "User-Agent": ua,
        "Referer": "https://music.163.com/",
      },
      body: "params=" + params,
      timeout: 20,
    }, (err, resp, respBody) => {
      if (err) return reject(new Error(String(err)));
      try { resolve(JSON.parse(respBody)); }
      catch (e) { reject(new Error("响应非 JSON: " + String(respBody).slice(0, 120))); }
    });
  });
}


/* eapi 失败时回退 weapi（ncmm 同时包含两套接口） */
async function api(cookie, apiPath, payload) {
  let first;
  try { first = await eapi(cookie, apiPath, payload); } catch (e) { first = { code: -1, message: String(e) }; }
  if (first.code === 200) { first._via = "eapi"; return first; }
  if (apiPath.indexOf("un/obtain") >= 0) return first;
  try {
    const second = await weapi(cookie, apiPath, payload);
    second._via = "weapi";
    second._eapiCode = first.code;
    return second;
  } catch (e) {
    console.log("weapi fallback: " + e);
    return first;
  }
}

function weapi(cookie, apiPath, payload) {
  const csrf = (cookie.match(/__csrf=([^;]+)/) || [])[1] || "";
  const body = Object.assign({}, payload, { csrf_token: csrf });
  const enc = weapiEncrypt(JSON.stringify(body));
  const url = "https://music.163.com/weapi" + apiPath.replace(/^\/api/, "") +
    "?csrf_token=" + encodeURIComponent(csrf);
  return new Promise((resolve, reject) => {
    $httpClient.post({
      url,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Cookie": cookie,
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Referer": "https://music.163.com/",
      },
      body: "params=" + encodeURIComponent(enc.params) + "&encSecKey=" + encodeURIComponent(enc.encSecKey),
      timeout: 20,
    }, (err, resp, respBody) => {
      if (err) return reject(new Error(String(err)));
      try { resolve(JSON.parse(respBody)); }
      catch (e) { reject(new Error("weapi 响应非 JSON: " + String(respBody).slice(0, 120))); }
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
