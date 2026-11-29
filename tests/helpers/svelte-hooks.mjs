import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

let compiler = null;

export async function load(url, context, next) {
  if (!url.startsWith('file:')) return next(url, context);
  const component = url.endsWith('.svelte');
  const runes = url.endsWith('.svelte.js');
  if (!component && !runes) return next(url, context);
  compiler ??= await import('svelte/compiler');
  const filename = fileURLToPath(url);
  const source = await readFile(filename, 'utf8');
  const { js } = component
    ? compiler.compile(source, { filename, generate: 'server' })
    : compiler.compileModule(source, { filename, generate: 'server' });
  return { format: 'module', source: js.code, shortCircuit: true };
}
