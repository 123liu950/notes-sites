'use strict';
/* 通用笔记站 API 共享逻辑（模板文件，同步到各站 api/）。
   零依赖：Node 原生 crypto / fetch。密码与 token 只从环境变量读。 */
const crypto = require('crypto');

const MAX_BODY_BYTES = 512 * 1024; // 请求体上限（正文最长约 20 万字）

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

/* 读取并解析 JSON 请求体；超限或非法 JSON 时抛带 status 的错误。 */
async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body) > MAX_BODY_BYTES) throw httpError(413, '请求体过大');
    try { return JSON.parse(req.body || '{}'); } catch (e) { throw httpError(400, '请求格式错误'); }
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw httpError(413, '请求体过大');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw || '{}'); } catch (e) { throw httpError(400, '请求格式错误'); }
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/* 常量时间比较：先哈希再 timingSafeEqual，避免长度泄漏与时序攻击。 */
function passwordOk(given) {
  const expected = process.env.EDIT_PASSWORD || '';
  if (!expected || typeof given !== 'string' || !given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function requirePost(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: '只支持 POST' });
    return false;
  }
  return true;
}

module.exports = { sendJson, readJsonBody, httpError, passwordOk, requirePost, MAX_BODY_BYTES };
