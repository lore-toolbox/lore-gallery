// A library in a folder of this device: no git, no internet. The files are read in the page and never copied.
import { bytesPrint, readCard } from './card.js';
import { languageFromTags, withoutLanguage } from './language.js';

const PREFIX = 'folder:';
const MOST_FILES = 20000;
const NEEDED = /\.(png|jpe?g|webp|gif)$|(^|\/)(README\.md|library\.json)$/i;

export const isFolder = (link) => link.startsWith(PREFIX);
export const folderName = (link) => link.slice(PREFIX.length);
/** Whether this browser can open the folder again by itself after a reload. */
export const remembers = () => typeof window.showDirectoryPicker === 'function';

/** The library is known, but its folder has to be chosen again. */
export class ClosedFolder extends Error { }

// link -> { files: Map of path -> File, handle, addresses: Map of path -> blob address }
const opened = new Map();

// ---- the folders the browser remembers, where it can ----

function store(mode, job) {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open('lore_gallery', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('folders');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const change = open.result.transaction('folders', mode);
            const request = job(change.objectStore('folders'));
            change.oncomplete = () => { open.result.close(); resolve(request.result); };
            change.onerror = change.onabort = () => { open.result.close(); reject(change.error); };
        };
    });
}
const remembered = (link) => store('readonly', (s) => s.get(link)).catch(() => null);

export async function forgetFolder(link) {
    closeFolder(link);
    await store('readwrite', (s) => s.delete(link)).catch(() => { });
}

export const forgetAllFolders = () => indexedDB.deleteDatabase('lore_gallery');

// ---- choosing and reading ----

function tooMany(files) {
    if (files.size >= MOST_FILES) throw new Error('This folder holds too many files. Choose the folder of your characters only.');
}

const hidden = (path) => path.split('/').some((part) => part.startsWith('.') || part === 'node_modules');

async function walk(handle, files = new Map(), before = '') {
    for await (const [name, entry] of handle.entries()) {
        const path = before + name;
        if (hidden(name)) continue;
        if (entry.kind === 'directory') {
            await walk(entry, files, `${path}/`);
        } else if (NEEDED.test(path)) {
            tooMany(files);
            files.set(path, await entry.getFile());
        }
    }
    return files;
}

/** The plain file field, for browsers that cannot remember a folder. Has to be called from a click. */
function askField() {
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.webkitdirectory = true;
        input.style.display = 'none';
        input.addEventListener('cancel', () => { input.remove(); resolve(null); });
        input.addEventListener('change', () => { input.remove(); resolve([...input.files]); });
        document.body.append(input); // Safari ignores a field that is not in the page
        input.click();
    });
}

export function closeFolder(link) {
    for (const address of opened.get(link)?.addresses.values() ?? []) URL.revokeObjectURL(address);
    opened.delete(link);
}

function keep(name, files, handle) {
    const link = PREFIX + name;
    closeFolder(link);
    opened.set(link, { files, handle, addresses: new Map() });
    return link;
}

/** Lets the user choose a folder. Returns its link, or null when they change their mind. */
export async function chooseFolder() {
    if (remembers()) {
        let handle;
        try {
            handle = await window.showDirectoryPicker({ id: 'lore-gallery', mode: 'read' });
        } catch (error) {
            if (error.name === 'AbortError') return null;
            throw error;
        }
        const link = keep(handle.name, await walk(handle), handle);
        await store('readwrite', (s) => s.put(handle, link)).catch(() => { }); // a private window may refuse
        return link;
    }
    const chosen = await askField();
    if (!chosen?.length) return null;
    const files = new Map();
    for (const file of chosen) {
        const path = file.webkitRelativePath.split('/').slice(1).join('/');
        if (hidden(path) || !NEEDED.test(path)) continue;
        tooMany(files);
        files.set(path, file);
    }
    return keep(chosen[0].webkitRelativePath.split('/')[0], files);
}

/** Opens a remembered folder again. With `ask`, from a click, the browser may ask the user. False when it has to be chosen. */
export async function reopenFolder(link, ask) {
    const handle = await remembered(link);
    if (!handle) return false;
    const allowed = await (ask ? handle.requestPermission({ mode: 'read' }) : handle.queryPermission({ mode: 'read' }));
    if (allowed !== 'granted') return false;
    keep(folderName(link), await walk(handle), handle);
    return true;
}

/** Whether the files can be read again without asking. */
export const isLive = (link) => Boolean(opened.get(link)?.handle);

export function folderFile(link, path) {
    return opened.get(link)?.files.get(path);
}

/** An address for an image of the folder, or nothing when it is not there. */
export function folderAddress(link, path) {
    const folder = opened.get(link);
    const file = folder?.files.get(path);
    if (!file) return '';
    if (!folder.addresses.has(path)) folder.addresses.set(path, URL.createObjectURL(file));
    return folder.addresses.get(path);
}

export async function openFolder(link) {
    if (opened.has(link)) return;
    let open = false;
    try {
        open = await reopenFolder(link, false);
    } catch (error) {
        console.debug('[Lore Gallery] Folder not opened again', link, error); // moved or deleted
    }
    if (!open) throw new ClosedFolder(`The folder “${folderName(link)}” is not open.`);
}

/** Lore Builder names the lorebook of a character "World for Name". */
function worldName(card) {
    const name = typeof card.character_book?.name === 'string' ? card.character_book.name.trim() : '';
    const end = ` for ${card.name}`;
    return name.endsWith(end) ? name.slice(0, -end.length).trim() : name;
}

const readBefore = new Map(); // so that opening the same folder again only reads what changed

async function readBot(link, path, file) {
    const version = `${link}|${path}|${file.size}|${file.lastModified}`;
    if (!readBefore.has(version)) {
        let bytes;
        try {
            bytes = await file.arrayBuffer();
        } catch {
            return null; // deleted meanwhile, or not allowed
        }
        const card = readCard(bytes);
        const tags = Array.isArray(card?.tags) ? card.tags.filter((t) => typeof t === 'string') : [];
        const language = languageFromTags(tags);
        readBefore.set(version, card && { id: bytesPrint(bytes), name: card.name, world: worldName(card), language, tags: withoutLanguage(tags, language) });
    }
    const known = readBefore.get(version);
    const world = path.includes('/') ? path.split('/')[0] : known?.world;
    return known && { path, key: path, id: known.id, name: known.name, world, group: world || folderName(link), language: known.language, tags: [...known.tags], thumbnail: folderAddress(link, path) };
}

/** The characters of a folder without library.json. The files are near, so all of them are read at once. */
export async function folderBots(link) {
    const pictures = [...opened.get(link).files].filter(([path]) => /\.png$/i.test(path)).sort(([a], [b]) => a.localeCompare(b));
    const bots = [];
    for (let at = 0; at < pictures.length; at += 8) {
        bots.push(...await Promise.all(pictures.slice(at, at + 8).map(([path, file]) => readBot(link, path, file))));
    }
    return bots.filter(Boolean);
}
