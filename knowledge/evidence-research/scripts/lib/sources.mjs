// 原文を取得し、照合に使うテキストとして保存する
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson, readRun, writeJson } from './run.mjs';
import { htmlTitle, htmlToText } from './text.mjs';

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 20 * 1024 * 1024;
const MIN_TEXT_LENGTH = 200;
const SOURCE_ID = /^S-[0-9a-f]{10}$/;

function pdfToText(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evidence-research-'));
  try {
    const file = path.join(dir, 'source.pdf');
    fs.writeFileSync(file, buffer);
    return execFileSync('pdftotext', ['-enc', 'UTF-8', file, '-'], { encoding: 'utf8', maxBuffer: MAX_BYTES * 4 });
  } catch (error) {
    throw new Error(`PDF から文字を取り出せない（要目視）: ${error.message}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function decode(buffer, contentType) {
  const head = buffer.subarray(0, 2048).toString('latin1');
  const charset = contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

function save(dir, meta, text) {
  if (!text.trim()) throw new Error('文字を取り出せなかった（要目視）');
  const id = `S-${createHash('sha256').update(`${meta.location}\n${text}`).digest('hex').slice(0, 10)}`;
  const textFile = path.join(dir, 'sources', `${id}.txt`);
  fs.writeFileSync(textFile, text);
  const saved = { id, ...meta, fetchedAt: new Date().toISOString(), length: text.length };
  writeJson(path.join(dir, 'sources', `${id}.json`), saved);
  return { ...saved, textFile };
}

async function readBody(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error(`大きすぎる（${MAX_BYTES} バイト超）`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function fetchSource(dir, url) {
  if (readRun(dir).scope === 'docs') throw new Error('調査対象が「資料のみ」なので、Web は取得できない');
  if (!/^https?:$/.test(new URL(url).protocol)) throw new Error('http / https の URL だけを取得できる');
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; evidence-research)', accept: 'text/html,text/plain,application/pdf,*/*' },
  });
  if (!response.ok) throw new Error(`取得できない: HTTP ${response.status}`);
  const type = response.headers.get('content-type') ?? '';
  const body = await readBody(response);
  const isPdf = type.includes('application/pdf') || body.subarray(0, 5).toString('latin1') === '%PDF-';
  if (!isPdf && /^(image|audio|video|font)\/|octet-stream|zip/.test(type)) throw new Error(`文字として読めない形式（要目視）: ${type}`);
  const raw = isPdf ? '' : decode(body, type);
  const isHtml = type.includes('html') || /^\s*<(!doctype html|html)/i.test(raw);
  const text = isPdf ? pdfToText(body) : isHtml ? htmlToText(raw) : raw;
  const saved = save(dir, {
    kind: 'web',
    format: isPdf ? 'pdf' : 'text',
    location: response.url || url,
    title: isHtml ? htmlTitle(raw) : '',
  }, text);
  const isShort = isHtml && text.length < MIN_TEXT_LENGTH;
  return isShort ? { ...saved, warning: '本文がほとんど無い。JavaScript で描画するページの可能性がある' } : saved;
}

export function addFile(dir, file) {
  if (readRun(dir).scope === 'web') throw new Error('調査対象が「インターネットのみ」なので、資料は使えない');
  const location = path.resolve(file);
  const stat = fs.statSync(location);
  if (!stat.isFile()) throw new Error(`ファイルではない: ${location}`);
  if (stat.size > MAX_BYTES) throw new Error(`大きすぎる（${MAX_BYTES} バイト超）`);
  const body = fs.readFileSync(location);
  const isPdf = body.subarray(0, 5).toString('latin1') === '%PDF-';
  if (!isPdf && body.includes(0)) throw new Error('文字として読めない形式（要目視）');
  return save(dir, {
    kind: 'file',
    format: isPdf ? 'pdf' : 'text',
    location,
    title: path.basename(location),
  }, isPdf ? pdfToText(body) : body.toString('utf8'));
}

export function readSource(dir, id) {
  if (!SOURCE_ID.test(id ?? '')) return null;
  const file = path.join(dir, 'sources', id);
  if (!fs.existsSync(`${file}.txt`)) return null;
  return { meta: readJson(`${file}.json`), text: fs.readFileSync(`${file}.txt`, 'utf8') };
}
