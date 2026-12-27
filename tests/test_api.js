'use strict';
/* api/save.js、api/redeploy.js 单元测试：mock fetch，不真提交。
   运行：node tests/test_api.js */
const assert = require('assert');
const path = require('path');

process.env.EDIT_PASSWORD = 'test-password';
process.env.GITHUB_TOKEN = 'test-token';
process.env.GITHUB_REPO = 'owner/notes-sites';
process.env.SITE_DIR = 'sites/langgraph';
process.env.GITHUB_BRANCH = 'main';
process.env.DEPLOY_HOOK_URL = 'https://api.vercel.com/v1/integrations/deploy/test-hook';

const save = require(path.join(__dirname, '..', 'template', 'api', 'save.js'));
const redeploy = require(path.join(__dirname, '..', 'template', 'api', 'redeploy.js'));

function mockRes() {
  return {
    statusCode: null, headers: {}, body: '',
    setHeader(k, v) { this.headers[k] = v; },
    end(s) { this.body = s; },
    json() { return JSON.parse(this.body); },
  };
}
const req = (body, method = 'POST') => ({ method, body });

(async () => {
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.includes('api.github.com') && (!opts.method || opts.method === 'GET')) {
      return { ok: true, status: 200, json: async () => ({ sha: 'abc123sha' }) };
    }
    if (url.includes('api.github.com') && opts.method === 'PUT') {
      return { ok: true, status: 200, json: async () => ({ commit: { sha: 'deadbeefcafe' } }) };
    }
    if (url.includes('integrations/deploy')) {
      return { ok: true, status: 201, json: async () => ({}) };
    }
    throw new Error('unexpected fetch: ' + url);
  };

  // 1) 密码错误拒绝，且不发任何外部请求
  let res = mockRes();
  await save(req({ slug: '001', content: 'x', password: 'wrong' }), res);
  assert.strictEqual(res.statusCode, 401);
  assert.strictEqual(calls.length, 0);

  // 2) slug 路径穿越拒绝
  res = mockRes();
  await save(req({ slug: '../001', content: 'x', password: 'test-password' }), res);
  assert.strictEqual(res.statusCode, 400);
  assert.strictEqual(calls.length, 0);

  // 3) 非 POST 拒绝
  res = mockRes();
  await save(req({}, 'GET'), res);
  assert.strictEqual(res.statusCode, 405);

  // 4) 正确密码：构造的 GitHub 请求正确（GET sha → PUT base64 内容）
  res = mockRes();
  const content = '# 标题\n\n正文修改\n';
  await save(req({ slug: '012', content, password: 'test-password' }), res);
  assert.strictEqual(res.statusCode, 200, res.body);
  assert.strictEqual(res.json().ok, true);
  assert.strictEqual(res.json().commit, 'deadbee');
  assert.strictEqual(calls.length, 2);
  assert.strictEqual(calls[0].url,
    'https://api.github.com/repos/owner/notes-sites/contents/sites/langgraph/notes/012.md?ref=main');
  assert.strictEqual(calls[0].opts.headers.Authorization, 'Bearer test-token');
  assert.strictEqual(calls[1].opts.method, 'PUT');
  const putBody = JSON.parse(calls[1].opts.body);
  assert.strictEqual(putBody.sha, 'abc123sha');
  assert.strictEqual(putBody.branch, 'main');
  assert.strictEqual(Buffer.from(putBody.content, 'base64').toString('utf8'), content);
  assert.ok(!res.body.includes('test-token') && !res.body.includes('test-password'));

  // 5) redeploy 密码错误拒绝、不调 hook
  calls.length = 0;
  res = mockRes();
  await redeploy(req({ password: 'wrong' }), res);
  assert.strictEqual(res.statusCode, 401);
  assert.strictEqual(calls.length, 0);

  // 6) redeploy 正确密码调 hook
  res = mockRes();
  await redeploy(req({ password: 'test-password' }), res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, process.env.DEPLOY_HOOK_URL);
  assert.strictEqual(calls[0].opts.method, 'POST');

  console.log('test_api: all 6 cases passed');
})().catch((err) => { console.error(err); process.exit(1); });
