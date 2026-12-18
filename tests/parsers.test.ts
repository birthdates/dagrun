import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildGraph } from '../src/core/graph.js';
import { parseGitHubActionsWorkflow, parseMakefile, parsePipeline } from '../src/parsers/index.js';

describe('parsers', () => {
  it('parses GitHub Actions YAML with inline & block needs', () => {
    const yaml = `
name: CI
jobs:
  # @duration: 15
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
  # @duration: 30
  build:
    needs: lint
    steps:
      - run: npm run build
  # @duration: 20
  deploy:
    needs:
      - lint
      - build
    steps:
      - run: echo deploy
`;
    const spec = parseGitHubActionsWorkflow(yaml);
    assert.equal(spec.name, 'CI');
    assert.equal(spec.tasks.length, 3);
    const graph = buildGraph(spec);
    assert.deepEqual(graph.dependencies.get('deploy'), ['lint', 'build']);
    assert.equal(graph.nodes.get('build')?.duration, 30);
  });

  it('parses Makefiles and filters .PHONY / variables', () => {
    const mk = `
.PHONY: all clean
CC = gcc
# @duration: 12
core:
\t$(CC) -c core.c
# @duration: 18
app: core
\t$(CC) -o app main.c
all: app
`;
    const spec = parseMakefile(mk, 'demo');
    assert.equal(spec.tasks.length, 3);
    const graph = buildGraph(spec);
    assert.deepEqual(graph.dependencies.get('app'), ['core']);
    assert.equal(graph.nodes.get('core')?.duration, 12);
  });

  it('auto-detects JSON pipelines', () => {
    const spec = parsePipeline(
      JSON.stringify({ name: 'auto', tasks: [{ id: 'a', duration: 10, needs: [] }] })
    );
    assert.equal(spec.name, 'auto');
    assert.equal(spec.tasks.length, 1);
  });
});
