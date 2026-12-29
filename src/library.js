// Reads a library: a git repo that holds character PNGs, or a folder of this device. Repos made by Lore Builder have an index (library.json)
// and a page for each world. Any other repo works too: its PNGs are listed and read one by one.
import { readCard } from './card.js';
import { folderAddress, folderBots, folderFile, folderName, isFolder, openFolder } from './folder.js';
import { languageCode, withoutLanguage } from './language.js';

export const OFFICIAL = 'https://github.com/lore-toolbox/lore-library';
// Where it was before. GitHub sends the former addresses on, but they would make it look like another library.
const FORMER = /^https:\/\/github\.com\/(?:vmorsiani|lore-toolbox)\/lore-builder-library(?=$|\|)/i;
const currentLink = (text) => text.replace(FORMER, OFFICIAL);

/** The settings with the address of today, in the libraries and in the keys of what was installed. */
export function withCurrentLinks({ libraries, installed, last }) {
    const records = Object.entries(installed);
    const former = records.filter(([key]) => FORMER.test(key)).map(([key, record]) => [currentLink(key), record]);
    return {
        libraries: [...new Set(libraries.map(currentLink))],
        // Installed from both addresses: the one from today's is the latest.
        installed: Object.fromEntries([...former, ...records.filter(([key]) => !FORMER.test(key))]),
        ...(last && { last: currentLink(last) }),
    };
}

const segments = (path) => path.split('/').map(encodeURIComponent).join('/');

async function get(url, options) {
    let response;
    try {
        response = await fetch(url, options);
    } catch {
        throw new Error('Could not reach the library. Check your connection.');
    }
    if (response.ok) return response;
    const limited = response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0');
    throw Object.assign(new Error(limited ? 'Too many requests for now. Try again in an hour.' : `Not found (${response.status}).`), { status: response.status });
}

/** Turns what someone pasted into a host, a project and a branch. Throws a message to show. */
export function parseLink(pasted) {
    const text = pasted.trim();
    let url;
    try {
        url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
    } catch {
        throw new Error('That is not a link.');
    }
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (url.hostname === 'github.com' || url.hostname === 'www.github.com') {
        if (parts.length < 2) throw new Error('The link of a GitHub repo looks like https://github.com/name/repo');
        const name = parts[1].replace(/\.git$/, '');
        const branch = parts[2] === 'tree' && parts[3] ? parts[3] : 'HEAD';
        if (branch === 'HEAD' && FORMER.test(`https://github.com/${parts[0]}/${name}`)) return parseLink(OFFICIAL);
        return { host: 'github', project: `${parts[0]}/${name}`, branch, name, url: `https://github.com/${parts[0]}/${name}${branch === 'HEAD' ? '' : `/tree/${segments(branch)}`}` };
    }
    if (url.hostname === 'gitlab.com') {
        const dash = parts.indexOf('-');
        const own = (dash > 0 ? parts.slice(0, dash) : parts);
        if (own.length < 2) throw new Error('The link of a GitLab repo looks like https://gitlab.com/name/repo');
        own[own.length - 1] = own[own.length - 1].replace(/\.git$/, '');
        const branch = dash > 0 && parts[dash + 1] === 'tree' && parts[dash + 2] ? parts[dash + 2] : 'HEAD';
        return { host: 'gitlab', project: own.join('/'), branch, name: own.at(-1), url: `https://gitlab.com/${own.join('/')}${branch === 'HEAD' ? '' : `/-/tree/${segments(branch)}`}` };
    }
    throw new Error('Only GitHub and GitLab links work for now.');
}

/** One file of a library. A folder answers like a repo does: 404 when the file is not there. */
async function read(repo, path, id, options) {
    if (repo.host !== 'folder') return get(fileUrl(repo, path, id), options);
    const file = folderFile(repo.url, path);
    if (!file) throw Object.assign(new Error('This file is no longer in the folder.'), { status: 404 });
    try {
        return new Response(await file.arrayBuffer());
    } catch {
        throw new Error('This file changed since the folder was opened. Read the folder again.');
    }
}

/** Address of one file of the repo. `id` is there so that a changed file is not served from the browser's cache. */
function fileUrl(repo, path, id = '') {
    if (repo.host === 'folder') return folderAddress(repo.url, path);
    if (repo.host === 'github') return `https://raw.githubusercontent.com/${segments(repo.project)}/${segments(repo.branch)}/${segments(path)}${id ? `?v=${encodeURIComponent(id)}` : ''}`;
    return `https://gitlab.com/api/v4/projects/${encodeURIComponent(repo.project)}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(repo.branch)}${id ? `&v=${encodeURIComponent(id)}` : ''}`;
}

/** Every file of the repo, as { path, id }. */
async function listFiles(repo) {
    if (repo.host === 'github') {
        const tree = await (await get(`https://api.github.com/repos/${segments(repo.project)}/git/trees/${encodeURIComponent(repo.branch)}?recursive=1`)).json();
        return tree.tree.filter((f) => f.type === 'blob').map((f) => ({ path: f.path, id: f.sha }));
    }
    const files = [];
    for (let page = '1'; page && files.length < 5000;) {
        const response = await get(`https://gitlab.com/api/v4/projects/${encodeURIComponent(repo.project)}/repository/tree?recursive=true&per_page=100&page=${page}&ref=${encodeURIComponent(repo.branch)}`);
        files.push(...(await response.json()).filter((f) => f.type === 'blob').map((f) => ({ path: f.path, id: f.id })));
        page = response.headers.get('x-next-page');
    }
    return files;
}

const text = (value) => typeof value === 'string' ? value : '';

function fromIndex(repo, index) {
    const worlds = new Map((Array.isArray(index.worlds) ? index.worlds : []).filter((w) => text(w?.name)).map((w) => [w.name, text(w.path)]));
    const bots = index.images.filter((i) => text(i?.path) && text(i.id)).map((i) => ({
        path: i.path,
        id: i.id,
        key: text(i.key) || i.path,
        name: text(i.name) || i.path.split('/').pop().replace(/\.png$/i, ''),
        world: text(i.world),
        group: text(i.world) || repo.name,
        language: languageCode(i.language),
        tags: withoutLanguage(Array.isArray(i.tags) ? i.tags.filter(text) : [], languageCode(i.language)),
        thumbnail: text(i.thumbnail) ? fileUrl(repo, i.thumbnail) : '',
    }));
    return { bots, folders: worlds };
}

function fromFiles(repo, files) {
    const bots = files.filter((f) => /\.png$/i.test(f.path)).map((f) => ({
        path: f.path,
        id: f.id,
        key: f.path,
        name: f.path.split('/').pop().replace(/\.png$/i, '').replace(/_/g, ' '),
        world: f.path.includes('/') ? f.path.split('/')[0] : '',
        group: f.path.includes('/') ? f.path.split('/')[0] : repo.name,
        tags: [],
        thumbnail: '',
        unread: true, // it may be any picture: only its content tells
    }));
    return { bots, folders: new Map() };
}

/** Loads a library: { repo, groups: [{ name, folder, bots }] } */
export async function loadLibrary(link) {
    const repo = isFolder(link) ? { host: 'folder', name: folderName(link), url: link } : parseLink(link);
    if (repo.host === 'folder') await openFolder(link);
    let index = null;
    try {
        index = await (await read(repo, 'library.json', '', { cache: 'no-cache' })).json();
    } catch (error) {
        if (error.status !== 404 && !(error instanceof SyntaxError)) throw error;
    }
    const { bots, folders } = index?.format === 'lore-builder-library' && Array.isArray(index.images) ? fromIndex(repo, index)
        : repo.host === 'folder' ? { bots: await folderBots(link), folders: new Map() }
            : fromFiles(repo, await listFiles(repo));
    const groups = new Map();
    for (const bot of bots) {
        if (!groups.has(bot.group)) groups.set(bot.group, { name: bot.group, folder: folders.get(bot.group) ?? '', bots: [] });
        groups.get(bot.group).bots.push(bot);
    }
    return { repo, groups: [...groups.values()] };
}

/** The sections of the first screen. Worlds with one character and no page of their own share the last one. */
export function sections(groups) {
    const alone = groups.filter((g) => g.bots.length === 1 && !g.folder);
    if (alone.length < 2) return { own: groups, shared: [] };
    return { own: groups.filter((g) => !alone.includes(g)), shared: alone.flatMap((g) => g.bots) };
}

const plain = (markdown) => markdown.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();

/** What the README of a world says: a first paragraph, a first picture, and a line about each character. */
export function readWorldPage(markdown) {
    const blocks = markdown.replace(/<!--[^]*?-->/g, '\n\n').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
    const page = { about: '', picture: '', lines: {} };
    let person = null, intro = true;
    for (const block of blocks) {
        const heading = block.match(/^(#{1,6})\s+(.+)$/m);
        if (heading && block.startsWith('#')) {
            if (heading[1].length > 1) intro = false;
            person = heading[1].length === 3 ? plain(heading[2]) : null;
            continue;
        }
        const picture = block.match(/^!\[[^\]]*\]\(([^)\s]+)[^)]*\)$/);
        if (intro && picture && !page.picture) page.picture = picture[1];
        else if (/^[!<|\-*[]/.test(block) || /^(Tags|\*\*Scenario)/.test(block)) continue;
        else if (intro && !page.about) page.about = plain(block);
        else if (person && !page.lines[person]) page.lines[person] = plain(block);
    }
    return page;
}

/** The page of a world, or null when it has none. */
export async function loadWorldPage(repo, folder) {
    if (!folder) return null;
    try {
        const page = readWorldPage(await (await read(repo, `${folder}/README.md`, '', { cache: 'no-cache' })).text());
        const inside = page.picture && !/^[a-z]+:|^\/|\.\./i.test(page.picture);
        return { ...page, picture: inside ? fileUrl(repo, `${folder}/${decodeURIComponent(page.picture)}`) : '' };
    } catch {
        return null; // the characters can be shown without it
    }
}

const files = new Map();

/** Downloads one character: { blob, picture, card }. `card` is null when the PNG holds no character. */
export function loadBot(repo, bot) {
    const url = repo.host === 'folder' ? `${repo.url}|${bot.path}|${bot.id}` : fileUrl(repo, bot.path, bot.id);
    if (!files.has(url)) {
        files.set(url, (async () => {
            const blob = new Blob([await (await read(repo, bot.path, bot.id)).arrayBuffer()], { type: 'image/png' });
            return { blob, picture: URL.createObjectURL(blob), card: readCard(await blob.arrayBuffer()) };
        })().catch((error) => { files.delete(url); throw error; }));
    }
    return files.get(url);
}
