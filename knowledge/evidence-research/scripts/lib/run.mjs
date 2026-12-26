// 1回の調査の記録先（run）の作成と読み書き
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SCOPES = ['docs', 'web', 'both'];
const FOLDERS = ['sources', 'matched', 'verify', 'verdicts'];

export function homeDir() {
  return process.env.EVIDENCE_RESEARCH_HOME ?? path.join(os.homedir(), '.claude', 'evidence-research');
}

function positive(value, name) {
  if (value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${name} は正の数で指定する: ${value}`);
  return number;
}

export function startRun({ slug, session, scope, usd, minutes }, now = new Date()) {
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(slug ?? '')) throw new Error('--slug は英小文字・数字・ハイフンで指定する');
  if (!SCOPES.includes(scope)) throw new Error(`--scope は ${SCOPES.join(' / ')} のどれか`);
  if (!/^[\w-]+$/.test(session ?? '')) throw new Error('--session が要る');
  const run = {
    session,
    scope,
    startedAt: now.toISOString(),
    limitUsd: positive(usd, '--usd'),
    limitMinutes: positive(minutes, '--minutes'),
  };
  const stamp = run.startedAt.slice(0, 19).replace(/\D/g, '');
  const dir = path.join(homeDir(), 'runs', `${slug}-${stamp}-${crypto.randomBytes(3).toString('hex')}`);
  for (const folder of FOLDERS) fs.mkdirSync(path.join(dir, folder), { recursive: true });
  writeJson(path.join(dir, 'run.json'), run);
  return dir;
}

export function readRun(dir) {
  const file = path.join(dir ?? '', 'run.json');
  if (!dir || !fs.existsSync(file)) throw new Error(`記録先が見つからない: ${dir}`);
  return readJson(file);
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''));
  } catch (error) {
    throw new Error(`JSON を読めない: ${file}（${error.message}）`);
  }
}

export function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

export function listJson(dir, folder) {
  return fs.readdirSync(path.join(dir, folder)).filter((name) => name.endsWith('.json')).sort()
    .map((name) => ({ name: name.slice(0, -'.json'.length), data: readJson(path.join(dir, folder, name)) }));
}
