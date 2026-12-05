#!/usr/bin/env node
/**
 * build.js —— 零依赖静态构建
 *
 *   node tools/build.js --env staging --out dist/staging
 *
 * 做的事：
 *   1. 把 index.html / styles / src 复制到 dist/<env>
 *   2. 生成 config/env.json（环境差异的唯一来源）
 *   3. 生成 health.json（给部署探针/验收用）
 *   4. 把版本号与 git sha 写进配置，便于线上核对
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ENVS, buildConfig, readVersion } = require('./env-config.js');

const ROOT = path.join(__dirname, '..');

function parseArgs(argv) {
  const out = { env: 'dev', out: path.join(ROOT, 'dist', 'dev'), gateway: '' };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--env') out.env = argv[++i];
    else if (a === '--out') out.out = path.resolve(argv[++i]);
    else if (a === '--gateway') out.gateway = argv[++i];
  }
  return out;
}

function sha() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch (e) {
    return '';
  }
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

function build(opts) {
  const env = opts.env;
  if (!ENVS[env]) throw new Error('未知环境：' + env);
  const out = opts.out;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  // 1. 静态资源
  fs.copyFileSync(path.join(ROOT, 'index.html'), path.join(out, 'index.html'));
  copyDir(path.join(ROOT, 'styles'), path.join(out, 'styles'));
  copyDir(path.join(ROOT, 'src'), path.join(out, 'src'));
  ['LICENSE', 'README.md'].forEach((f) => {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) fs.copyFileSync(p, path.join(out, f));
  });

  // 2. 环境配置
  const cfg = buildConfig(env, { gatewayUrl: opts.gateway, sha: sha() });
  fs.mkdirSync(path.join(out, 'config'), { recursive: true });
  fs.writeFileSync(path.join(out, 'config', 'env.json'), JSON.stringify(cfg, null, 2) + '\n', 'utf8');

  // 3. 探针
  fs.writeFileSync(path.join(out, 'health.json'), JSON.stringify({
    status: 'ok',
    env: env,
    version: cfg.version,
    sha: cfg.build.sha,
    builtAt: cfg.build.time
  }, null, 2) + '\n', 'utf8');

  // 4. 防搜索：dist 不该被索引（正式站点可按需去掉）
  fs.writeFileSync(path.join(out, 'robots.txt'), env === 'prod' ? 'User-agent: *\nAllow: /\n' : 'User-agent: *\nDisallow: /\n', 'utf8');

  const kb = (dir) => {
    let total = 0;
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else total += fs.statSync(p).size;
      }
    })(dir);
    return Math.round(total / 1024);
  };

  return { out, cfg, kb: kb(out) };
}

module.exports = { build, parseArgs };

if (require.main === module) {
  const args = parseArgs(process.argv);
  const res = build(args);
  console.log('构建完成：' + args.env + ' -> ' + path.relative(ROOT, res.out));
  console.log('  版本 ' + res.cfg.version + '  sha ' + (res.cfg.build.sha || '-') + '  体积 ' + res.kb + ' KB');
  console.log('  功能开关 ' + JSON.stringify(res.cfg.features));
  console.log('  云端网关 ' + (res.cfg.ai.gatewayUrl || '（未配置）'));
}
