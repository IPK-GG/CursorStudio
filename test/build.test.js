/**
 * build.test.js —— 四套环境的构建产物与开关矩阵
 *
 *   node test/build.test.js
 *
 * 验的是"制度"而不是代码细节：环境差异只能来自 tools/env-config.js，
 * 构建产物必须带上正确的 env.json / health.json，生产环境必须关掉调试入口。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'out', 'dist');
const { build } = require(path.join(ROOT, 'tools', 'build.js'));
const { ENVS, buildConfig } = require(path.join(ROOT, 'tools', 'env-config.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' | ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' | ' + extra : '')); }
}

fs.rmSync(OUT, { recursive: true, force: true });

/* ------------------------------------------------ 1. 逐环境构建 */

const results = {};
for (const env of Object.keys(ENVS)) {
  const gateway = env === 'staging' ? 'https://gw.example.com/v1' : '';
  const res = build({ env, out: path.join(OUT, env), gateway });
  results[env] = res;

  const cfg = JSON.parse(fs.readFileSync(path.join(res.out, 'config', 'env.json'), 'utf8'));
  check(env + '：env.json 的 env 字段正确', cfg.env === env, cfg.env);
  check(env + '：版本号来自 VERSION', /^\d+\.\d+\.\d+$/.test(cfg.version), cfg.version);
  check(env + '：带 git sha', /^[0-9a-f]{7,}$/.test(cfg.build.sha), cfg.build.sha || '(空)');

  const health = JSON.parse(fs.readFileSync(path.join(res.out, 'health.json'), 'utf8'));
  check(env + '：health.json 可用', health.status === 'ok' && health.env === env && health.sha === cfg.build.sha);

  const need = ['index.html', 'styles/app.css', 'src/ui/app.js', 'src/engine/agent.js', 'config/env.json'];
  check(env + '：关键文件齐全', need.every(f => fs.existsSync(path.join(res.out, f))));

  const robots = fs.readFileSync(path.join(res.out, 'robots.txt'), 'utf8');
  check(env + '：' + (env === 'prod' ? '允许索引' : '禁止索引'),
    env === 'prod' ? /Allow: \//.test(robots) : /Disallow: \//.test(robots));

  if (env === 'staging') {
    check('staging：网关地址被注入', cfg.ai.gatewayUrl === 'https://gw.example.com/v1', cfg.ai.gatewayUrl);
  }
  if (env === 'prod' || env === 'staging') {
    check(env + '：前端不存 key', cfg.features.localKeyStorage === false);
  }
  if (env === 'prod') {
    check('prod：关闭 selftest 入口', cfg.features.selftest === false);
    check('prod：关闭调试日志', cfg.features.debugOverlay === false);
  }
  if (env === 'test') {
    check('test：禁止真实计费的云端调用', cfg.features.cloudEnhance === false);
  }
  if (env === 'dev') {
    check('dev：调试与自检都开着', cfg.features.debugOverlay === true && cfg.features.selftest === true);
  }
}

/* ------------------------------------- 2. 默认值与环境矩阵一致 */

const fallback = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'env.default.json'), 'utf8'));
const devCfg = buildConfig('dev');
check('env.default.json 与 dev 开关一致',
  JSON.stringify(fallback.features) === JSON.stringify(devCfg.features),
  JSON.stringify(fallback.features));

/* ------------------------------------- 3. 生产产物里不能有测试入口 */

const prodIndex = fs.readFileSync(path.join(OUT, 'prod', 'index.html'), 'utf8');
check('prod：页面里没有硬编码的自检调用', prodIndex.indexOf('SELFTEST') < 0);
check('prod：入口仍是 index.html', prodIndex.indexOf('<title>') === 0 || prodIndex.indexOf('<title>') > 0);

/* ------------------------------------- 4. 未知环境必须报错 */

let threw = false;
try { build({ env: 'production', out: path.join(OUT, 'bad') }); } catch (e) { threw = /未知环境/.test(e.message); }
check('未知环境名会拒绝构建', threw);

console.log('\n----');
console.log(fail ? ('共 ' + fail + ' 项失败，' + pass + ' 项通过') : ('全部通过（' + pass + ' 项）'));
process.exit(fail ? 1 : 0);
