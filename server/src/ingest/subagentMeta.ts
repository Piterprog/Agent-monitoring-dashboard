import fs from 'node:fs/promises';
import path from 'node:path';

export interface SubagentMeta {
  agentId: string; type: string; description: string; toolUseId?: string;
  spawnDepth?: number; finished: boolean; model?: string;
}

export async function readSubagentMeta(file: string): Promise<SubagentMeta | null> {
  try {
    const j = JSON.parse(await fs.readFile(file, 'utf8'));
    const agentId = path.basename(file).replace(/^agent-/, '').replace(/\.meta\.json$/, '');
    return {
      agentId, type: String(j.agentType ?? 'agent'), description: String(j.description ?? ''),
      ...(j.toolUseId ? { toolUseId: String(j.toolUseId) } : {}),
      ...(j.spawnDepth != null ? { spawnDepth: Number(j.spawnDepth) } : {}),
      finished: j.finished === true,
      ...(j.model ? { model: String(j.model) } : {}),
    };
  } catch { return null; }
}
