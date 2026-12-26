// セッションの記録から、調査を始めてからの使用量を集計する
import { PROJECTS_DIR, readAssistantEntries, transcriptFiles } from './transcripts.mjs';

// USD / 100万トークン: 入力、出力、キャッシュ読み込み。書き込みは入力の 1.25 倍（5分）/ 2 倍（1時間）
// 出典: https://platform.claude.com/docs/en/about-claude/pricing （2026-12-26 確認）
const PRICES = {
  'claude-fable-5-2': [8, 40, 0.2],
  'claude-fable-5-1': [10, 50, 0.25],
  'claude-fable-5': [10, 50, 1],
  'claude-opus-5-6': [4, 20, 0.2],
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-opus-5': [5, 25, 0.5],
  'claude-sonnet-5-6': [2, 10, 0.1],
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-sonnet-5': [2, 10, 0.2],
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
  'claude-haiku-4-5': [1, 5, 0.1],
};
const HAIKU_LONG = { model: 'claude-haiku-5-5', threshold: 100_000, multiplier: 5 };
const WEB_SEARCH_USD = 0.01;
// WebSearch ツールは裏で別のモデルを使い、その分は記録に載らない。実測した1回あたりの金額で補う
const WEB_SEARCH_TOOL_USD = 0.012;
const WRAP_UP_PERCENT = 70;

/** 金額を返す。単価が分からないモデルは null */
export function costOf(model, usage) {
  const name = model.replace(/-\d{8}$/, '');
  const price = PRICES[name];
  if (!price) return null;
  const [input, output, cacheRead] = price;
  const written = usage.cache_creation_input_tokens ?? 0;
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const isLong = name === HAIKU_LONG.model && usage.input_tokens + written + read > HAIKU_LONG.threshold;
  const tokens = usage.input_tokens * input + usage.output_tokens * output + read * cacheRead
    + (written - hour) * input * 1.25 + hour * input * 2;
  const searches = usage.server_tool_use?.web_search_requests ?? 0;
  return (tokens / 1_000_000) * (isLong ? HAIKU_LONG.multiplier : 1) + searches * WEB_SEARCH_USD;
}

/** 1つの応答が複数の行に分かれるので、応答 ID ごとに最後の1件だけを数える */
function readActivity(run, projectsDir) {
  const responses = new Map();
  const searches = new Set();
  for (const { file } of transcriptFiles(run.session, projectsDir)) {
    for (const { timestamp, message } of readAssistantEntries(file)) {
      if (!message.usage || message.model === '<synthetic>' || Date.parse(timestamp) < Date.parse(run.startedAt)) continue;
      responses.set(message.id, { model: message.model, usage: message.usage });
      for (const block of message.content ?? []) if (block.type === 'tool_use' && block.name === 'WebSearch') searches.add(block.id);
    }
  }
  return { responses: [...responses.values()], searches: searches.size };
}

export function measure(run, { now = new Date(), projectsDir = PROJECTS_DIR } = {}) {
  const { responses, searches } = readActivity(run, projectsDir);
  const costs = responses.map(({ model, usage }) => ({ model, usd: costOf(model, usage) }));
  const usd = costs.reduce((sum, cost) => sum + (cost.usd ?? 0), searches * WEB_SEARCH_TOOL_USD);
  const minutes = (now.getTime() - Date.parse(run.startedAt)) / 60_000;
  const ratios = [run.limitUsd && usd / run.limitUsd, run.limitMinutes && minutes / run.limitMinutes].filter((ratio) => ratio !== null);
  const percent = ratios.length ? Math.round(Math.max(...ratios) * 100) : null;
  return {
    usd: Number(usd.toFixed(4)),
    minutes: Number(minutes.toFixed(1)),
    limitUsd: run.limitUsd,
    limitMinutes: run.limitMinutes,
    percent,
    webSearches: searches,
    decision: percent === null || percent < WRAP_UP_PERCENT ? 'continue' : percent < 100 ? 'wrap_up' : 'stop',
    unpricedModels: [...new Set(costs.filter((cost) => cost.usd === null).map((cost) => cost.model))],
  };
}
