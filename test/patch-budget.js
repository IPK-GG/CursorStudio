// patch-budget.js —— 网关：每日预算上限 + 消费统计
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'server', 'gateway.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) 常量
s = s.replace(
  /const CACHE_ON = process\.env\.AI_CACHE !== '0';/,
  `const PRICE = Number(process.env.AI_PRICE || 0.5);
const DAILY_BUDGET = Number(process.env.AI_DAILY_BUDGET || 0);   // 0 = 不限
const SPEND_FILE = path.join(process.env.AI_CACHE_DIR || path.join(__dirname, '..', '.cache', 'ai'), 'spend.json');

function today() { return new Date().toISOString().slice(0, 10); }

function loadSpend() {
  try {
    const raw = JSON.parse(fs.readFileSync(SPEND_FILE, 'utf8'));
    if (raw && raw.date === today()) return raw;
  } catch (e) { /* 首次或损坏 */ }
  return { date: today(), calls: 0, spend: 0 };
}

function saveSpend(v) {
  try { fs.mkdirSync(path.dirname(SPEND_FILE), { recursive: true }); fs.writeFileSync(SPEND_FILE, JSON.stringify(v)); } catch (e) { /* ignore */ }
}

const CACHE_ON = process.env.AI_CACHE !== '0';`
);

// 2) 请求前检查预算
s = s.replace(
  /      const pose = String\(body\.pose \|\| 'hold-front'\);/,
  `      const pose = String(body.pose || 'hold-front');
      const spend = loadSpend();
      if (DAILY_BUDGET > 0 && spend.spend + PRICE > DAILY_BUDGET) {
        sendJson(res, 429, {
          ok: false,
          error: '今日预算已用完（已花 ¥' + spend.spend.toFixed(1) + ' / 上限 ¥' + DAILY_BUDGET.toFixed(1) + '），明天再试或改 AI_DAILY_BUDGET'
        });
        return;
      }`
);

// 3) 成功后累加消费
s = s.replace(
  /        state\.used\+\+;/,
  `        state.used++;
        spend.calls++;
        spend.spend = Math.round((spend.spend + PRICE) * 100) / 100;
        saveSpend(spend);`
);

// 4) /health 暴露预算与今日消费
s = s.replace(
  /      pricePerImage: Number\(process\.env\.AI_PRICE \|\| 0\.5\),/,
  `      pricePerImage: PRICE,
      dailyBudget: DAILY_BUDGET,
      todaySpend: loadSpend().spend,
      todayCalls: loadSpend().calls,`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched gateway');
