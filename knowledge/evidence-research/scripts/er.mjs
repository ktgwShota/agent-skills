#!/usr/bin/env node
// evidence-research のスクリプトの入口。結果は標準出力、失敗は標準エラーと終了コード 1 で返す
import { parseArgs } from 'node:util';
import { collectEvidence, prepareVerification, readVerification, renderEvidence, saveClaims, saveVerdicts } from './lib/claims.mjs';
import { readRun, startRun } from './lib/run.mjs';
import { addFile, fetchSource } from './lib/sources.mjs';
import { findReturn } from './lib/transcripts.mjs';
import { measure } from './lib/usage.mjs';

const USAGE = `使い方:
  er.mjs start --slug 名前 --session ID --scope docs|web|both [--usd 金額] [--minutes 分]
  er.mjs fetch --run 記録先 URL            Web の原文を保存する
  er.mjs add --run 記録先 ファイル         資料の原文を保存する
  er.mjs save-claims --run 記録先 --batch Q1-a1    収集担当の返答を記録から取り出し、引用を照合する
  er.mjs prepare-verify --run 記録先 --name V1 --ids Q1-a1-1,Q1-a1-2
  er.mjs show-verify --run 記録先 --name V1        検証する主張と引用を出す
  er.mjs save-verdicts --run 記録先 --name V1      検証担当の返答を記録から取り出して保存する
  er.mjs evidence --run 記録先             証拠の一覧を出す
  er.mjs status --run 記録先               使用量と予算の残りを出す`;

const summary = ({ claims, notFound, unavailable }) => ({
  claims: claims.map(({ id, status, claim }) => ({ id, status, claim })),
  notFound,
  unavailable,
});

const COMMANDS = {
  start: (options) => ({ run: startRun(options) }),
  fetch: (options, [url]) => fetchSource(options.run, url),
  add: (options, [file]) => addFile(options.run, file),
  'save-claims': (options) => summary(saveClaims(options.run, options.batch, findReturn(readRun(options.run), 'batch', options.batch))),
  'show-verify': (options) => readVerification(options.run, options.name),
  'save-verdicts': (options) => saveVerdicts(options.run, options.name, findReturn(readRun(options.run), 'name', options.name)),
  'prepare-verify': (options) => prepareVerification(options.run, options.name, (options.ids ?? '').split(',').filter(Boolean)),
  evidence: (options) => renderEvidence(collectEvidence(options.run)),
  status: (options) => measure(readRun(options.run)),
};

async function main() {
  const names = ['slug', 'session', 'scope', 'usd', 'minutes', 'run', 'batch', 'name', 'ids'];
  const { values, positionals: [command, ...rest] } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(names.map((name) => [name, { type: 'string' }])),
  });
  if (!Object.hasOwn(COMMANDS, command ?? '')) throw new Error(USAGE);
  const result = await COMMANDS[command](values, rest);
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error.cause ? `${error.message}: ${error.cause.message}` : error.message);
  process.exitCode = 1;
});
