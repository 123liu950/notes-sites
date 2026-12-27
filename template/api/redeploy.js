'use strict';
/* POST /api/redeploy {password}
   校验编辑密码后调用 Vercel Deploy Hook 触发重新部署。
   环境变量：EDIT_PASSWORD、DEPLOY_HOOK_URL（只存服务器端，不进仓库）。 */
const { sendJson, readJsonBody, passwordOk, requirePost } = require('./_shared');

module.exports = async (req, res) => {
  if (!requirePost(req, res)) return;
  try {
    const body = await readJsonBody(req);
    if (!passwordOk(body.password)) {
      return sendJson(res, 401, { ok: false, error: '密码错误' });
    }
    const hook = process.env.DEPLOY_HOOK_URL;
    if (!hook) {
      return sendJson(res, 500, { ok: false, error: '服务器未配置重新部署' });
    }
    const hookRes = await fetch(hook, { method: 'POST' });
    if (!hookRes.ok) {
      return sendJson(res, 502, { ok: false, error: '触发部署失败（' + hookRes.status + '）' });
    }
    return sendJson(res, 200, { ok: true });
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    return sendJson(res, status, {
      ok: false,
      error: status === 500 ? '服务器错误' : err.message,
    });
  }
};
