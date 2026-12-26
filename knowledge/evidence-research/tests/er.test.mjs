import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { collectEvidence, prepareVerification, readVerification, renderEvidence, saveClaims, saveVerdicts } from '../scripts/lib/claims.mjs';
import { readRun, startRun } from '../scripts/lib/run.mjs';
import { addFile, fetchSource } from '../scripts/lib/sources.mjs';
import { findQuote, htmlToText } from '../scripts/lib/text.mjs';
import { findReturn } from '../scripts/lib/transcripts.mjs';
import { costOf, measure } from '../scripts/lib/usage.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'er-test-'));
process.env.EVIDENCE_RESEARCH_HOME = temp;
after(() => fs.rmSync(temp, { recursive: true, force: true }));

let count = 0;
const newRun = (options = {}) => startRun({ slug: `t${(count += 1)}`, session: 's1', scope: 'both', ...options });

describe('引用の照合', () => {
  const source = '前置き。\nNode.js 24 supports “permission”\nmodel by default.\n後ろ。';

  test('改行と引用符の違いは同じとみなし、行番号を返す', () => {
    const result = findQuote(source, 'supports "permission" model by default');
    assert.equal(result.status, 'matched');
    assert.equal(result.line, 2);
    assert.match(result.context, /前置き/);
  });
  test('1語でも違えば不一致にする', () => {
    assert.equal(findQuote(source, 'supports permission model by request').status, 'mismatch');
  });
  test('否定を落とした引用は不一致にする', () => {
    assert.equal(findQuote('This API is not deprecated today.', 'This API is deprecated today').status, 'mismatch');
  });
  test('短すぎる引用は確かめられないとする', () => {
    assert.equal(findQuote(source, 'Node.js').status, 'too_short');
  });
  test('全角と半角、結合文字の違いを吸収する', () => {
    assert.equal(findQuote('ＡＰＩの上限は１００件か\u3099目安です', 'APIの上限は100件が目安です').status, 'matched');
  });
  test('改ページからページ番号を求める', () => {
    assert.equal(findQuote('page one\fthis is on page two', 'this is on page two').page, 2);
  });
});

test('HTML から本文だけを取り出す', () => {
  const text = htmlToText('<head><title>x</title></head><script>bad()</script><p>a &lt; <b>b</b>&#39;s</p><p>if x < 3</p>');
  assert.equal(text, "a < b's\n\nif x < 3");
});

describe('原文の保存', () => {
  let server;
  let origin;
  before(async () => {
    server = http.createServer((request, response) => {
      if (request.url === '/missing') return response.writeHead(404).end();
      if (request.url === '/image') return response.writeHead(200, { 'content-type': 'image/png' }).end('x');
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return response.end(`<title>Doc</title><p>The limit is 100 requests per minute.</p><p>${request.url === '/app' ? '' : 'word '.repeat(60)}</p>`);
    });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    origin = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());

  test('Web の原文を保存し、題名を記録する', async () => {
    const saved = await fetchSource(newRun(), `${origin}/doc`);
    assert.equal(saved.title, 'Doc');
    assert.match(fs.readFileSync(saved.textFile, 'utf8'), /100 requests/);
    assert.equal(saved.warning, undefined);
  });
  test('本文がほとんど無いページは警告する', async () => {
    assert.match((await fetchSource(newRun(), `${origin}/app`)).warning, /JavaScript/);
  });
  test('取得できないページと画像は失敗にする', async () => {
    await assert.rejects(fetchSource(newRun(), `${origin}/missing`), /HTTP 404/);
    await assert.rejects(fetchSource(newRun(), `${origin}/image`), /要目視/);
    await assert.rejects(fetchSource(newRun(), 'file:///etc/passwd'), /http/);
  });
  test('資料のみの調査では Web を、インターネットのみの調査では資料を拒む', async () => {
    await assert.rejects(fetchSource(newRun({ scope: 'docs' }), `${origin}/doc`), /資料のみ/);
    assert.throws(() => addFile(newRun({ scope: 'web' }), import.meta.filename), /インターネットのみ/);
  });
});

describe('主張から証拠の一覧まで', () => {
  const setup = () => {
    const dir = newRun();
    const file = path.join(temp, 'spec.md');
    fs.writeFileSync(file, '# 仕様\n上限は1分あたり100件とする。\n古い API は廃止しない予定である。\n');
    const { id } = addFile(dir, file);
    const input = {
      claims: [
        { claim: '上限は100件', quote: '上限は1分あたり100件とする。', sourceId: id },
        { claim: '古い API は廃止される', quote: '古い API は廃止しない予定である。', sourceId: id },
        { claim: '捏造', quote: '上限は1分あたり500件とする。', sourceId: id },
        { claim: '出典なし', quote: '上限は1分あたり100件とする。', sourceId: '../../run' },
      ],
      notFound: [{ question: '課金の有無', searched: ['spec.md'], queries: ['料金'] }],
      unavailable: [{ location: 'https://example.com', reason: 'HTTP 403' }],
    };
    return { dir, input };
  };

  test('照合の結果を主張ごとに分ける', () => {
    const { dir, input } = setup();
    assert.deepEqual(saveClaims(dir, 'Q1-a1', input).claims.map((claim) => claim.status), ['matched', 'matched', 'mismatch', 'no_source']);
  });
  test('再調査は2回までしか受け付けない', () => {
    const { dir, input } = setup();
    assert.throws(() => saveClaims(dir, 'Q1-a4', input), /再調査/);
  });
  test('照合を通っていない主張は検証に出せない', () => {
    const { dir, input } = setup();
    saveClaims(dir, 'Q1-a1', input);
    assert.throws(() => prepareVerification(dir, 'V1', ['Q1-a1-3']), /照合を通っていない/);
  });
  test('判定に応じて分け、検証していない主張は根拠に使わない', () => {
    const { dir, input } = setup();
    saveClaims(dir, 'Q1-a1', input);
    assert.match(renderEvidence(collectEvidence(dir)), /検証していない[^#]*- 上限は100件/);
    assert.doesNotMatch(renderEvidence(collectEvidence(dir)), /Q1-a1-|原文:/);
    prepareVerification(dir, 'V1', ['Q1-a1-1', 'Q1-a1-2']);
    assert.deepEqual(Object.keys(readVerification(dir, 'V1').items[0]), ['id', 'claim', 'quote', 'context', 'source']);
    saveVerdicts(dir, 'V1', { verdicts: [{ id: 'Q1-a1-1', verdict: 'supported', reason: '' }, { id: 'Q1-a1-2', verdict: 'contradicted', reason: '廃止しないとある' }] });
    const evidence = collectEvidence(dir);
    assert.deepEqual(evidence.claims.map((claim) => claim.state), ['verified', 'contradicted', 'unconfirmed', 'unconfirmed']);
    const text = renderEvidence(evidence);
    assert.match(text, /spec\.md:2/);
    assert.match(text, /課金の有無（探した場所: spec\.md \/ 検索語: 料金）/);
    assert.match(text, /HTTP 403/);
  });
  test('足りない判定、頼んでいない主張の判定、知らない値は受け付けない', () => {
    const { dir, input } = setup();
    saveClaims(dir, 'Q1-a1', input);
    prepareVerification(dir, 'V1', ['Q1-a1-1']);
    const ok = { id: 'Q1-a1-1', verdict: 'supported' };
    assert.throws(() => saveVerdicts(dir, 'V1', { verdicts: [] }), /足りない/);
    assert.throws(() => saveVerdicts(dir, 'V1', { verdicts: [ok, { id: 'Q1-a1-2', verdict: 'supported' }] }), /頼んでいない/);
    assert.throws(() => saveVerdicts(dir, 'V1', { verdicts: [{ ...ok, verdict: 'true' }] }), /どれか/);
  });
});

describe('使用量', () => {
  const usage = { input_tokens: 12, output_tokens: 1070, cache_read_input_tokens: 207928, cache_creation_input_tokens: 69479, cache_creation: { ephemeral_1h_input_tokens: 16446, ephemeral_5m_input_tokens: 53033 } };
  const setup = (model = 'claude-sonnet-5-5') => {
    const projectsDir = fs.mkdtempSync(path.join(temp, 'projects-'));
    const entry = (id, timestamp) => JSON.stringify({ type: 'assistant', timestamp, message: { id, model, usage } });
    fs.mkdirSync(path.join(projectsDir, 'p', 's1', 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(projectsDir, 'p', 's1.jsonl'), [entry('old', '2026-01-01T00:00:00Z'), entry('a', '2026-01-02T00:01:00Z'), entry('a', '2026-01-02T00:01:01Z'), '{"broken'].join('\n'));
    fs.writeFileSync(path.join(projectsDir, 'p', 's1', 'subagents', 'agent-1.jsonl'), entry('b', '2026-01-02T00:02:00Z'));
    return projectsDir;
  };
  const run = { session: 's1', startedAt: '2026-01-02T00:00:00Z', limitUsd: null, limitMinutes: null };
  const now = new Date('2026-01-02T00:08:00Z');

  test('公式の合計と同じ金額になる', () => {
    assert.ok(Math.abs(costOf('claude-sonnet-5-5', usage) - 0.2298833) < 1e-9);
  });
  test('開始後の応答だけを、重複を除いてサブエージェントも含めて数える', () => {
    assert.equal(measure(run, { now, projectsDir: setup() }).usd, 0.4598);
  });
  test('Web 検索は、記録に載らない分を1回ごとに足す', () => {
    const projectsDir = setup();
    const content = [{ type: 'tool_use', name: 'WebSearch', id: 'w1' }];
    fs.appendFileSync(path.join(projectsDir, 'p', 's1.jsonl'), `\n${JSON.stringify({ type: 'assistant', timestamp: '2026-01-02T00:03:00Z', message: { id: 'a', model: 'claude-sonnet-5-5', usage, content } })}`);
    const result = measure(run, { now, projectsDir });
    assert.equal(result.webSearches, 1);
    assert.equal(result.usd, 0.4718);
  });
  test('7割でまとめに入り、上限で止める', () => {
    const decide = (limits) => measure({ ...run, ...limits }, { now, projectsDir: setup() }).decision;
    assert.equal(decide({}), 'continue');
    assert.equal(decide({ limitUsd: 1 }), 'continue');
    assert.equal(decide({ limitUsd: 0.6 }), 'wrap_up');
    assert.equal(decide({ limitUsd: 0.4 }), 'stop');
    assert.equal(decide({ limitUsd: 1, limitMinutes: 10 }), 'wrap_up');
  });
  test('単価が分からないモデルは、0円とせずに名前を知らせる', () => {
    assert.deepEqual(measure(run, { now, projectsDir: setup('claude-new-9') }).unpricedModels, ['claude-new-9']);
  });
});

test('エージェントの返答は、サブエージェントの記録から最新のものを原文のまま取り出す', () => {
  const projectsDir = fs.mkdtempSync(path.join(temp, 'projects-'));
  const folder = path.join(projectsDir, 'p', 's1', 'subagents');
  fs.mkdirSync(folder, { recursive: true });
  const line = (minute, text) => JSON.stringify({ type: 'assistant', timestamp: `2026-01-02T00:0${minute}:00Z`, message: { id: String(minute), content: [{ type: 'text', text }] } });
  const reply = (quote) => `\`\`\`json\n${JSON.stringify({ batch: 'Q1-a1', claims: [{ quote }] })}\n\`\`\``;
  fs.writeFileSync(path.join(projectsDir, 'p', 's1.jsonl'), line(9, reply('進行役が書いたもの')));
  fs.writeFileSync(path.join(folder, 'agent-1.jsonl'), [line(1, reply('古い')), line(2, '途中 { の文')].join('\n'));
  fs.writeFileSync(path.join(folder, 'agent-2.jsonl'), line(3, reply('新しい "引用"')));
  const run = { session: 's1', startedAt: '2026-01-02T00:00:00Z' };
  assert.equal(findReturn(run, 'batch', 'Q1-a1', projectsDir).claims[0].quote, '新しい "引用"');
  assert.throws(() => findReturn(run, 'batch', 'Q2-a1', projectsDir), /見つからない/);
});

test('不正な指定では始めない', () => {
  assert.throws(() => newRun({ scope: 'all' }), /--scope/);
  assert.throws(() => newRun({ slug: '../x' }), /--slug/);
  assert.throws(() => newRun({ usd: '-1' }), /正の数/);
});

test('同じ名前の調査を同じ時刻に始めても、記録先は分かれる', () => {
  const now = new Date('2026-12-26T00:00:00Z');
  const first = startRun({ slug: 'same', session: 's1', scope: 'docs', usd: '3' }, now);
  const second = startRun({ slug: 'same', session: 's2', scope: 'docs', usd: '1' }, now);
  assert.notEqual(first, second);
  assert.equal(readRun(first).limitUsd, 3);
});
