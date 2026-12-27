'use strict';
/* POST /api/save {slug, content, password}
   校验编辑密码后，用 GitHub Contents API 更新仓库里
   <SITE_DIR>/notes/<slug>.md，提交触发 Vercel 自动部署。
   环境变量：EDIT_PASSWORD、GITHUB_TOKEN、GITHUB_REPO（owner/name）、
   SITE_DIR（如 sites/langgraph）、GITHUB_BRANCH（默认 main）。
   只改正文：slug 严格校验，标题与篇目结构不在此接口范围内。 */
const { sendJson, readJsonBody, passwordOk, requirePost } = require('./_shared');

const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const MAX_CONTENT_CHARS = 200000;

module.exports = async (req, res) => {
  if (!requirePost(req, res)) return;
  try {
    const body = await readJsonBody(req);
    if (!passwordOk(body.password)) {
      return sendJson(res, 401, { ok: false, error: '密码错误' });
    }
    const slug = body.slug;
    const content = body.content;
    if (typeof slug !== 'string' || !SLUG_RE.test(slug)) {
      return sendJson(res, 400, { ok: false, error: '篇目编号不合法' });
    }
    if (typeof content !== 'string' || content.length > MAX_CONTENT_CHARS) {
      return sendJson(res, 400, { ok: false, error: '正文内容不合法或过长' });
    }

    const token = process.env.GITHUB_TOKEN;
    const repo = process.env.GITHUB_REPO;
    const siteDir = (process.env.SITE_DIR || '').replace(/^\/+|\/+$/g, '');
    const branch = process.env.GITHUB_BRANCH || 'main';
    if (!token || !repo || !siteDir) {
      return sendJson(res, 500, { ok: false, error: '服务器未配置保存功能' });
    }
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || siteDir.includes('..')) {
      return sendJson(res, 500, { ok: false, error: '服务器配置不合法' });
    }

    const path = siteDir + '/notes/' + slug + '.md';
    const apiBase = 'https://api.github.com/repos/' + repo + '/contents/' +
      path.split('/').map(encodeURIComponent).join('/');
    const headers = {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'notes-sites-editor',
    };

    // 先取当前文件 sha（Contents API 更新必需）
    const getRes = await fetch(apiBase + '?ref=' + encodeURIComponent(branch), { headers });
    if (getRes.status === 404) {
      return sendJson(res, 404, { ok: false, error: '仓库中找不到该篇笔记' });
    }
    if (!getRes.ok) {
      return sendJson(res, 502, { ok: false, error: '读取仓库失败（GitHub ' + getRes.status + '）' });
    }
    const current = await getRes.json();

    const putRes = await fetch(apiBase, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'docs(' + siteDir + '): 更新笔记 ' + slug,
        content: Buffer.from(content, 'utf8').toString('base64'),
        sha: current.sha,
        branch,
      }),
    });
    if (!putRes.ok) {
      return sendJson(res, 502, { ok: false, error: '提交失败（GitHub ' + putRes.status + '）' });
    }
    const result = await putRes.json();
    return sendJson(res, 200, {
      ok: true,
      commit: result.commit && result.commit.sha ? result.commit.sha.slice(0, 7) : null,
    });
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    return sendJson(res, status, {
      ok: false,
      error: status === 500 ? '服务器错误' : err.message,
    });
  }
};
