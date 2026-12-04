import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hostRuntimeDirectory } from 'auto-agent/host-runtime';
import { verifyNldftAssets } from 'auto-agent/nldft-models';
import { verifyCoraxRuntime } from './corax-runtime';

/** Read the shipped entry point so renaming a linked guide needs no build-script edit. */
export async function verifySkillReferences(directory: string) {
  const visited = new Set<string>();
  async function visit(filePath: string) {
    if (visited.has(filePath)) return;
    visited.add(filePath);
    const markdown = await readFile(filePath, 'utf8');
    for (const match of markdown.matchAll(
      /\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+["'][^\n]*?["'])?\s*\)/g,
    )) {
      const href = match[1] ?? match[2];
      if (/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(href)) continue;
      const file = decodeURIComponent(href.split(/[?#]/)[0]);
      if (!file) continue;
      const target = resolve(dirname(filePath), file);
      const local = relative(directory, target);
      assert.ok(
        local !== '..' && !local.startsWith(`..${sep}`) && !isAbsolute(local),
        `Skill reference outside package: ${href}`,
      );
      assert.ok((await stat(target)).isFile(), `Missing skill reference: ${target}`);
      if (target.endsWith('.md')) await visit(target);
    }
  }
  await visit(resolve(directory, 'SKILL.md'));
}

/** The same acceptance checks run on the staged tree and the extracted installer. */
export async function verifyDesktopRuntime(runtime: string) {
  const manifest = join(runtime, 'package.json');
  const deployed = JSON.parse(await readFile(manifest, 'utf8'));
  assert.equal(deployed.name, 'auto-agent', 'Packaged runtime must preserve the session identity');
  const require = createRequire(manifest);
  function shipped(specifier: string) {
    const entry = require.resolve(specifier);
    const local = relative(join(runtime, 'node_modules'), entry);
    assert.ok(
      !isAbsolute(local) && !local.startsWith('..'),
      `Resolved outside runtime: ${specifier}`,
    );
    return entry;
  }
  for (const name of ['@coraxjs/core', '@auto-agent/climber-mcp', '@auto-agent/sam-files', 'tsx']) {
    assert.ok(deployed.dependencies?.[name], `Missing production dependency: ${name}`);
    shipped(name === '@auto-agent/sam-files' ? `${name}/reader` : name);
  }
  shipped('@auto-agent/climber-mcp/cli');
  shipped('@auto-agent/sam-files/write');
  const { samProfiles } = await import(
    pathToFileURL(shipped('@auto-agent/sam-files/profiles')).href
  );
  const { profiles } = await samProfiles({});
  for (const product of ['g5', 'g12'])
    assert.ok(
      profiles.some((p: { product: string }) => p.product === product),
      `Missing SAM profiles: ${product}`,
    );

  const files = [
    'NODE-LICENSE',
    '.output/server/index.mjs',
    'skills/device-automation/assets/library.sqlite',
    'sandbox.ts',
    'memory.ts',
  ];
  if (process.platform !== 'darwin') files.push(process.platform === 'win32' ? 'node.exe' : 'node');
  if (process.platform === 'win32') {
    files.push('install-reset.mjs');
    const host = relative(runtime, hostRuntimeDirectory(runtime));
    for (const name of [
      'busybox.exe',
      'rg.exe',
      'busybox-source.tgz',
      'ripgrep.zip',
      'NOTICE.txt',
      'RIPGREP-COPYING',
      'RIPGREP-LICENSE-MIT',
    ])
      files.push(join(host, name));
  }
  for (const file of files)
    assert.ok((await stat(join(runtime, file))).isFile(), `Missing runtime resource: ${file}`);
  await verifyCoraxRuntime(runtime);
  await verifySkillReferences(join(runtime, 'skills/device-automation'));
  await verifyNldftAssets(runtime);
  const prepared = JSON.parse(
    await readFile(join(runtime, '.output/.corax/compile/sandbox-prepared-artifacts.json'), 'utf8'),
  );
  assert.ok(
    prepared.entries?.length &&
      prepared.entries.every((entry: { providerName: string }) => entry.providerName === 'host'),
    'Packaged runtime must select the real host sandbox',
  );
}
