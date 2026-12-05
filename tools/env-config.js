/**
 * env-config.js —— 四套环境的唯一事实来源
 *
 * Dev / Test / Staging / Prod 的差异只允许写在这里，禁止在代码里散落 if (env === 'prod')。
 * 构建时由 tools/build.js 生成 dist/<env>/config/env.json 一并发布。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

const ENVS = {
  dev: {
    name: '开发环境',
    description: '本地/开发机，随时可改，最宽松。',
    features: {
      debugOverlay: true,
      selftest: true,
      cloudEnhance: true,
      localKeyStorage: true,
      frameSequence: false
    },
    ai: { gatewayUrl: '', model: 'gpt-4o-mini', requireUserConsent: true },
    telemetry: { enabled: false }
  },
  test: {
    name: '测试环境',
    description: 'CI 与 QA 使用；跑得起全部自检，但禁止真实计费的云端调用。',
    features: {
      debugOverlay: true,
      selftest: true,
      cloudEnhance: false,
      localKeyStorage: true,
      frameSequence: false
    },
    ai: { gatewayUrl: '', model: 'gpt-4o-mini', requireUserConsent: true },
    telemetry: { enabled: false }
  },
  staging: {
    name: '预发布环境',
    description: '尽量贴近线上；云端增强走部署方网关，前端不接触 key。',
    features: {
      debugOverlay: false,
      selftest: true,
      cloudEnhance: true,
      localKeyStorage: false,
      frameSequence: false
    },
    ai: { gatewayUrl: '__GATEWAY__', model: 'gpt-4o-mini', requireUserConsent: true },
    telemetry: { enabled: false }
  },
  prod: {
    name: '生产环境',
    description: '对外正式服务；关闭调试与自检入口，云端增强只经网关。',
    features: {
      debugOverlay: false,
      selftest: false,
      cloudEnhance: true,
      localKeyStorage: false,
      frameSequence: false
    },
    ai: { gatewayUrl: '__GATEWAY__', model: 'gpt-4o-mini', requireUserConsent: true },
    telemetry: { enabled: false }
  }
};

const ENV_NAMES = Object.keys(ENVS);

function readVersion() {
  try {
    return fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  } catch (e) {
    return '0.0.0';
  }
}

/**
 * 生成某个环境的完整配置。
 * gatewayUrl：由 CI 的 environment secret 注入，未提供时留空（前端会提示未配置网关）。
 */
function buildConfig(env, opts) {
  const o = opts || {};
  if (!ENVS[env]) throw new Error('未知环境：' + env + '（可选 ' + ENV_NAMES.join(' / ') + '）');
  const base = JSON.parse(JSON.stringify(ENVS[env]));
  const gateway = o.gatewayUrl || process.env.AI_GATEWAY_URL || '';
  base.ai.gatewayUrl = base.ai.gatewayUrl === '__GATEWAY__' ? gateway : base.ai.gatewayUrl;
  return {
    env: env,
    name: base.name,
    description: base.description,
    version: o.version || readVersion(),
    features: base.features,
    ai: base.ai,
    telemetry: base.telemetry,
    build: {
      sha: o.sha || '',
      time: o.time || new Date().toISOString(),
      channel: env
    }
  };
}

module.exports = { ENVS, ENV_NAMES, buildConfig, readVersion };

/* 直接运行：node tools/env-config.js prod [输出路径] */
if (require.main === module) {
  const env = process.argv[2] || 'dev';
  const out = process.argv[3] || path.join(ROOT, 'config', 'env.json');
  const cfg = buildConfig(env);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  console.log('已写出 ' + env + ' 配置 -> ' + out);
}
