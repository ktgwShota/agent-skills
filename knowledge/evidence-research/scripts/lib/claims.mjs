// 収集担当の主張を照合し、検証担当に渡す形と、報告に使う証拠の一覧を作る
import fs from 'node:fs';
import path from 'node:path';
import { listJson, readJson, readRun, writeJson } from './run.mjs';
import { readSource } from './sources.mjs';
import { findQuote } from './text.mjs';

// Q1-a1 が最初の調査、a2 と a3 が再調査。a4 以降は受け付けない
const BATCH = /^Q[1-9]\d*-a[1-3]$/;
const VERIFICATION = /^V[1-9]\d*$/;
export const VERDICTS = ['supported', 'insufficient', 'contradicted'];

const REASONS = {
  mismatch: '引用が原文に見つからない',
  too_short: '引用が短すぎて確かめられない',
  no_source: '保存した原文がない',
};

function checkBatch(batch) {
  if (!BATCH.test(batch ?? '')) throw new Error(`名前は Q1-a1 の形にする。再調査は a3（2回目）まで: ${batch}`);
}

function matchClaim(dir, claim, id) {
  const base = { id, claim: String(claim.claim ?? '').trim(), quote: String(claim.quote ?? '').trim() };
  if (!base.claim) throw new Error(`${id}: claim が空`);
  const source = readSource(dir, claim.sourceId);
  if (!source) return { ...base, status: 'no_source' };
  const { id: sourceId, kind, format, location, title, fetchedAt } = source.meta;
  return { ...base, ...findQuote(source.text, base.quote), source: { id: sourceId, kind, format, location, title, fetchedAt } };
}

/** 収集担当の結果を保存し、その場で照合する */
export function saveClaims(dir, batch, input) {
  readRun(dir);
  checkBatch(batch);
  if (!Array.isArray(input.claims)) throw new Error('claims が配列ではない');
  const result = {
    claims: input.claims.map((claim, index) => matchClaim(dir, claim, `${batch}-${index + 1}`)),
    notFound: input.notFound ?? [],
    unavailable: input.unavailable ?? [],
  };
  writeJson(path.join(dir, 'matched', `${batch}.json`), result);
  return result;
}

function allClaims(dir) {
  return listJson(dir, 'matched').flatMap(({ data }) => data.claims);
}

/** 検証担当には、主張・引用・前後の文・出典だけを渡す */
export function prepareVerification(dir, name, ids) {
  readRun(dir);
  if (!VERIFICATION.test(name ?? '')) throw new Error('--name は V1 の形にする');
  if (!ids.length) throw new Error('--ids が要る');
  const claims = new Map(allClaims(dir).map((claim) => [claim.id, claim]));
  const items = ids.map((id) => {
    const claim = claims.get(id);
    if (!claim) throw new Error(`主張が見つからない: ${id}`);
    if (claim.status !== 'matched') throw new Error(`照合を通っていない主張は検証に出せない: ${id}`);
    const { location, title, fetchedAt } = claim.source;
    return { id, claim: claim.claim, quote: claim.quote, context: claim.context, source: { location, title, fetchedAt } };
  });
  const file = path.join(dir, 'verify', `${name}.json`);
  if (fs.existsSync(file)) throw new Error(`同じ名前がすでにある: ${name}`);
  writeJson(file, { items });
  return { name, count: items.length };
}

export function readVerification(dir, name) {
  readRun(dir);
  if (!VERIFICATION.test(name ?? '')) throw new Error('--name は V1 の形にする');
  return readJson(path.join(dir, 'verify', `${name}.json`));
}

export function saveVerdicts(dir, name, input) {
  const asked = readVerification(dir, name).items.map((item) => item.id);
  if (!Array.isArray(input.verdicts)) throw new Error('verdicts が配列ではない');
  const answered = input.verdicts.map((verdict) => verdict.id);
  const missing = asked.filter((id) => !answered.includes(id));
  const extra = answered.filter((id, index) => !asked.includes(id) || answered.indexOf(id) !== index);
  if (missing.length) throw new Error(`判定が足りない: ${missing.join(', ')}`);
  if (extra.length) throw new Error(`頼んでいない主張か、重複した判定がある: ${extra.join(', ')}`);
  const invalid = input.verdicts.find((verdict) => !VERDICTS.includes(verdict.verdict));
  if (invalid) throw new Error(`判定は ${VERDICTS.join(' / ')} のどれか: ${invalid.verdict}`);
  writeJson(path.join(dir, 'verdicts', `${name}.json`), { verdicts: input.verdicts });
  return { saved: input.verdicts.length };
}

function readVerdicts(dir) {
  const files = listJson(dir, 'verdicts').sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  return new Map(files.flatMap(({ data }) => data.verdicts.map((verdict) => [verdict.id, verdict])));
}

function stateOf(claim, verdict) {
  if (claim.status !== 'matched') return { state: 'unconfirmed', reason: REASONS[claim.status] };
  if (!verdict) return { state: 'matchedOnly', reason: '' };
  const states = { supported: 'verified', contradicted: 'contradicted', insufficient: 'unconfirmed' };
  return { state: states[verdict.verdict], reason: verdict.reason ?? '' };
}

export function collectEvidence(dir) {
  readRun(dir);
  const verdicts = readVerdicts(dir);
  const batches = listJson(dir, 'matched');
  return {
    claims: batches.flatMap(({ data }) => data.claims.map((claim) => ({ ...claim, ...stateOf(claim, verdicts.get(claim.id)) }))),
    notFound: batches.flatMap(({ name, data }) => data.notFound.map((entry) => ({ batch: name, ...entry }))),
    unavailable: batches.flatMap(({ name, data }) => data.unavailable.map((entry) => ({ batch: name, ...entry }))),
  };
}

function citation({ source, line, page }) {
  if (source.format === 'pdf') return `${source.location} p.${page}`;
  return source.kind === 'file' ? `${source.location}:${line}` : source.location;
}

function claimLines(claim) {
  const lines = [`- [${claim.id}] ${claim.claim}`];
  if (claim.reason) lines.push(`  - 理由: ${claim.reason.replace(/\s+/g, ' ')}`);
  return [...lines, `  - 原文: 「${claim.quote.replace(/\s+/g, ' ')}」`, `  - 出典: ${citation(claim)}（取得 ${claim.source.fetchedAt.slice(0, 10)}）`];
}

/** 検証を通っていない主張は、根拠として引けないように番号と原文を出さない */
function unusableLine({ claim, reason }) {
  return `- ${claim}${reason ? `（${reason.replace(/\s+/g, ' ')}）` : ''}`;
}

const list = (value) => [value ?? []].flat().join('、') || '記録なし';

export function renderEvidence({ claims, notFound, unavailable }) {
  const pick = (state, toLines = claimLines) => claims.filter((claim) => claim.state === state).flatMap(toLines);
  const sections = [
    ['検証済み（結論の根拠に使える）', pick('verified')],
    ['矛盾する証拠（引用は主張と逆のことを示している）', pick('contradicted')],
    ['検証していない（使うなら先に検証に出す）', pick('matchedOnly', unusableLine)],
    ['未確認（「分からなかったこと」にだけ書ける）', pick('unconfirmed', unusableLine)],
    ['見つからなかった', notFound.map((entry) => `- [${entry.batch}] ${entry.question}（探した場所: ${list(entry.searched)} / 検索語: ${list(entry.queries)}）`)],
    ['確認できなかった', unavailable.map((entry) => `- [${entry.batch}] ${entry.location}（${entry.reason}）`)],
  ];
  return sections.filter(([, lines]) => lines.length).map(([title, lines]) => `## ${title}\n\n${lines.join('\n')}`).join('\n\n') || '証拠はまだない';
}
