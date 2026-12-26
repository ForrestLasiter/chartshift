// Reading a file into a song, whatever kind of file it is. Used to open one,
// and to add many to the library at once.
import { loadProject } from './project.js';
import { importImage, importPdf } from './importer.js';
import { splitChordPro } from './songtext.js';
import { newWrite } from '../editor/writing.js';
import { pastedSongText } from './pasteText.js';
import { LIMITS } from './songSchema.js';

export const OPENABLE = /\.(chartshift|pdf|png|jpe?g|cho|chopro|crd|pro|txt)$/i;
export const baseName = (name) => name.replace(/\.[^.]+$/, '');
const extension = (name) => (name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
const CHORDPRO_EXT = new Set(['cho', 'chopro', 'crd', 'pro']);

/**
 * { kind: 'song', doc } a saved song;
 * { kind: 'written', write, name, how } text, to be laid out as a typed song;
 * { kind: 'chart', pages, atlases, ids, notes } a PDF or picture taken apart.
 */
export async function readFile(file, progress) {
  const ext = extension(file.name), name = baseName(file.name);
  if (file.data.byteLength > LIMITS.fileBytes) throw new Error('It is too large.');
  if (ext === 'chartshift') return { kind: 'song', name, doc: await loadProject(file.data) };
  if (CHORDPRO_EXT.has(ext) || ext === 'txt') {
    if (file.data.byteLength > LIMITS.chordProBytes) throw new Error('It is too large to be a song’s text.');
    const source = new TextDecoder().decode(file.data);
    if (ext === 'txt') return { kind: 'written', name, how: 'text', write: newWrite({ title: name }, pastedSongText(source)) };
    const { meta, text } = splitChordPro(source);
    return { kind: 'written', name: meta.title || name, how: 'chordpro', write: newWrite(meta, text) };
  }
  const ids = { piece: 1, group: 1, page: 1 }, atlases = [];
  const { pages, notes } = await (ext === 'pdf' ? importPdf : importImage)(file.data, ids, atlases, progress);
  return { kind: 'chart', name, pages, atlases, ids, notes };
}
