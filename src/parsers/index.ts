import path from 'node:path';
import type { PipelineSpec } from '../core/types.js';
import { parseGitHubActionsWorkflow } from './github-actions.js';
import { parseJsonPipeline } from './json.js';
import { parseMakefile } from './makefile.js';

export type InputFormat = 'json' | 'github-actions' | 'makefile' | 'auto';

/**
 * Parses a pipeline manifest from JSON, GitHub Actions YAML, or Makefile.
 */
export function parsePipeline(
  content: string,
  options?: { filePath?: string; format?: InputFormat }
): PipelineSpec {
  const filePath = options?.filePath ?? '';
  const baseName = filePath ? path.basename(filePath, path.extname(filePath)) : 'pipeline';
  const format = options?.format && options.format !== 'auto'
    ? options.format
    : detectFormat(content, filePath);

  switch (format) {
    case 'json':
      return parseJsonPipeline(content, baseName);
    case 'github-actions':
      return parseGitHubActionsWorkflow(content, baseName);
    case 'makefile':
      return parseMakefile(content, baseName);
  }
}

export function detectFormat(content: string, filePath = ''): Exclude<InputFormat, 'auto'> {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath).toLowerCase();

  if (ext === '.json') return 'json';
  if (ext === '.yml' || ext === '.yaml') return 'github-actions';
  if (base === 'makefile' || base.endsWith('.makefile') || ext === '.mk') return 'makefile';

  const trimmed = content.trimStart();
  if (trimmed.startsWith('{')) return 'json';
  if (/^jobs:/m.test(content)) return 'github-actions';
  return 'makefile';
}

export { parseJsonPipeline, parseGitHubActionsWorkflow, parseMakefile };
