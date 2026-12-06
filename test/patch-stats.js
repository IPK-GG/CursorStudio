// patch-stats.js —— /stats 统计 + 可选内容审核钩子
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'server', 'gateway.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) 计数器
s = s.replace(
  /const state = \{ used: 0, cacheHits: 0,/,
  `const state = { used: 0, cacheHits: 0, requests: 0, failures: 0, totalMs: 0,`
);

// 2) 审核钩子（可选）
s = s.replace(
  /async function callProvider\(req\) \{/,
  `async function moderate(image) {
  const url = process.env.AI_MODERATION_URL;
  if (!url) return { ok: true, skipped: true };
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: image })
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j && j.ok === false) return { ok: false, reason: j.reason || '内容审核未通过' };
    return { ok: true };
  } catch (e) {
    return { ok: true, note: '审核服务不可达，已放行：' + String(e.message || e) };
  }
}

async function callProvider(req) {`
);

// 3) 请求流程：计数 + 审核
s = s.replace(
  /      const pose = String\(body\.pose \|\| 'hold-front'\);/,
  `      state.requests++;
      const pose = String(body.pose || 'hold-front');`
);

s = s.replace(
  /      const spend = loadSpend\(\);/,
  `      const mod = await moderate(body.image);
      if (!mod.ok) {
        state.failures++;
        sendJson(res, 400, { ok: false, error: '内容审核未通过：' + mod.reason });
        return;
      }
      const spend = loadSpend();`
);

// 4) 成功/失败计数与耗时
s = s.replace(
  /        state\.used\+\+;/,
  `        state.used++;
        state.totalMs += Date.now() - started;`
);
s = s.replace(
  /      \} catch \(e\) \{\n        state\.lastError = String\(e\.message \|\| e\);/,
  `      } catch (e) {
        state.failures++;
        state.lastError = String(e.message || e);`
);

// 5) /stats 接口 + health 摘要
s = s.replace(
  /  if \(url\.pathname === '\/api\/pose' && req\.method === 'POST'\) \{/,
  `  if (url.pathname === '/stats') {
    sendJson(res, 200, {
      status: 'ok',
      provider: PROVIDER,
      model: defaultModel(),
      requests: state.requests,
      successes: state.used,
      failures: state.failures,
      cacheHits: state.cacheHits,
      avgMs: state.used ? Math.round(state.totalMs / state.used) : 0,
      todaySpend: loadSpend().spend,
      todayCalls: loadSpend().calls,
      dailyBudget: DAILY_BUDGET,
      moderation: process.env.AI_MODERATION_URL ? 'on' : 'off'
    });
    return;
  }

  if (url.pathname === '/api/pose' && req.method === 'POST') {`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
