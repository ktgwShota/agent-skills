// Claude Code が残すセッションの記録を読む
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');

export function transcriptFiles(session, projectsDir = PROJECTS_DIR) {
  const files = fs.readdirSync(projectsDir).flatMap((project) => {
    const main = path.join(projectsDir, project, `${session}.jsonl`);
    const subagents = path.join(projectsDir, project, session, 'subagents');
    const children = fs.existsSync(subagents)
      ? fs.readdirSync(subagents, { recursive: true }).map(String).filter((name) => name.endsWith('.jsonl')).map((name) => path.join(subagents, name))
      : [];
    return [...(fs.existsSync(main) ? [{ file: main, isSubagent: false }] : []), ...children.map((file) => ({ file, isSubagent: true }))];
  });
  if (!files.length) throw new Error(`セッションの記録が見つからない: ${session}`);
  return files;
}

function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null; // 書き込み中の行
  }
}

export function readAssistantEntries(file) {
  return fs.readFileSync(file, 'utf8').split('\n').map(parseLine).filter((entry) => entry?.type === 'assistant' && entry.message);
}

function parseReturn(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  return parseLine(text.slice(start, end + 1));
}

/** エージェントが最後に返した JSON のうち、key の値が一致する最新のものを返す */
export function findReturn(run, key, value, projectsDir = PROJECTS_DIR) {
  const found = transcriptFiles(run.session, projectsDir).filter(({ isSubagent }) => isSubagent).flatMap(({ file }) => {
    const texts = readAssistantEntries(file)
      .filter((entry) => Date.parse(entry.timestamp) >= Date.parse(run.startedAt))
      .flatMap((entry) => (Array.isArray(entry.message.content) ? entry.message.content : [])
        .filter((block) => block.type === 'text').map((block) => ({ at: Date.parse(entry.timestamp), data: parseReturn(block.text) })));
    return texts.filter(({ data }) => data?.[key] === value).slice(-1);
  }).sort((a, b) => a.at - b.at);
  if (!found.length) throw new Error(`${key} が ${value} の返答が見つからない。JSON の形で返しているか確かめる`);
  return found.at(-1).data;
}
