// The gallery itself: what is on the screen, and what the buttons do.
import { messageParts, noteBlocks, recommendedPersona } from './card.js';
import { loadBot, loadLibrary, loadWorldPage, parseLink, sections } from './library.js';
import { languageChoices, languageFromTags, languageName, speaks, withoutLanguage } from './language.js';
import { ClosedFolder, chooseFolder, closeFolder, folderName, forgetFolder, isFolder, isLive, remembers, reopenFolder } from './folder.js';
import { compare, fieldNames, findCharacter, install, openChat, update } from './install.js';
import { beforeUninstall, uninstall } from './uninstall.js';
import { MINE, myCharacters, readMine } from './mine.js';

const PAGE = 60; // characters shown at once in a group

/** Makes an element. Text goes in as text, never as HTML. */
export function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props ?? {})) {
        if (value === undefined || value === false || value === null) continue;
        if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
        else if (key in el && key !== 'list') el[key] = value;
        else el.setAttribute(key, value === true ? '' : value);
    }
    el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
    return el;
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const list = (names, most = 8) => names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', ');

const languageBadge = (code) => h('span', { className: 'lg-badge lg-badge-language', title: languageName(code) }, code.toUpperCase());

/** One block of noteBlocks(), from a stranger: only these elements, and text goes in as text. */
function noteBlock({ kind, lines }) {
    const write = (parts) => parts.map((p) => p.kind === 'link' ? h('a', { href: p.url, title: p.url, target: '_blank', rel: 'noopener noreferrer' }, p.text) : p.kind === 'plain' ? p.text : h(p.kind, null, p.text));
    if (kind === 'title') return h('h4', null, write(lines[0]));
    if (kind === 'list') return h('ul', null, lines.map((line) => h('li', null, write(line))));
    return h('p', null, lines.map((line, i) => [i > 0 && h('br'), write(line)]));
}

export class Gallery {
    constructor(settings, save, official) {
        Object.assign(this, { settings, save, official });
        this.libraries = new Map(); // link -> promise of the library
        this.pages = new Map(); // world folder address -> promise of its page
        this.updates = new Set(); // keys of installed characters that have an update
        this.link = settings.libraries.includes(settings.last) ? settings.last : settings.libraries[0] ?? '';
        this.filter = 'All';
        this.search = '';
        this.language = '';
        this.more = new Set();
        this.body = h('div', { className: 'lg-body' });
        this.panel = h('div', { id: 'lore_gallery_panel', className: 'drawer-content closedDrawer' }, this.body);
        this.panel.setAttribute('role', 'region');
        this.panel.setAttribute('aria-label', 'Lore Gallery');
        // SillyTavern closes its panels on a click outside. A button that is redrawn by its own click would count as outside.
        for (const type of ['click', 'mousedown', 'touchend']) this.panel.addEventListener(type, (e) => e.stopPropagation());
        this.panel.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            if (this.view === 'home') this.close();
            else this.home();
        });
        this.reader = new IntersectionObserver((seen) => {
            for (const s of seen) {
                if (!s.isIntersecting) continue;
                this.reader.unobserve(s.target);
                s.target.read?.();
            }
        }, { root: this.panel, rootMargin: '400px' });
    }

    // ---- open and close, the way SillyTavern's own panels do ----

    get isOpen() { return this.panel.classList.contains('openDrawer'); }

    toggle() {
        if (this.isOpen) return this.close();
        for (const el of document.querySelectorAll('.openDrawer:not(.pinnedOpen)')) el.classList.replace('openDrawer', 'closedDrawer');
        for (const el of document.querySelectorAll('.openIcon:not(.drawerPinnedOpen)')) el.classList.replace('openIcon', 'closedIcon');
        this.panel.classList.replace('closedDrawer', 'openDrawer');
        this.icon.classList.replace('closedIcon', 'openIcon');
        this.readableAccent();
        // The files of a folder may have changed while the gallery was closed.
        if (isLive(this.link)) this.readAgain(this.link);
        else this.home();
    }

    close() {
        this.panel.classList.replace('openDrawer', 'closedDrawer');
        this.icon.classList.replace('openIcon', 'closedIcon');
    }

    /** The accent is the quote colour of the user's theme. The text on it has to stay readable. */
    readableAccent() {
        const probe = h('span', { className: 'lg-probe' });
        this.panel.append(probe);
        const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
        probe.remove();
        const light = [r, g, b].map((c) => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        this.panel.style.setProperty('--lg-on', 0.2126 * light[0] + 0.7152 * light[1] + 0.0722 * light[2] > 0.18 ? '#141414' : '#ffffff');
    }

    // ---- data ----

    async library(link) {
        if (link === MINE) return myCharacters(); // always as they are now
        if (!this.libraries.has(link)) {
            this.libraries.set(link, loadLibrary(link).catch((error) => { this.libraries.delete(link); throw error; }));
        }
        return this.libraries.get(link);
    }

    /** Reads a folder again. With `ask`, from a click, the user may have to choose it again. */
    async readAgain(link, ask = false) {
        const open = await reopenFolder(link, ask).catch(() => false); // moved, deleted, or not allowed
        if (!open && ask) {
            let chosen;
            try {
                chosen = await chooseFolder();
            } catch (error) {
                return this.tell(error);
            }
            if (!chosen) return;
            this.dropLibrary(chosen);
            return this.useLibrary(chosen);
        }
        if (!open) closeFolder(link); // the first screen then offers to open it
        this.dropLibrary(link);
        if (this.link === link) await this.home();
    }

    /** Forgets what was read, not what was installed. */
    dropLibrary(link) {
        this.libraries.delete(link);
        for (const id of [...this.pages.keys()]) if (id.startsWith(`${link}|`)) this.pages.delete(id);
    }

    /** Shows a library that was just added. */
    useLibrary(link) {
        if (!this.settings.libraries.includes(link)) this.settings.libraries.push(link);
        this.save();
        this.link = link;
        this.filter = 'All';
        this.search = '';
        this.language = '';
        return this.home();
    }

    tell(error) {
        console.error('[Lore Gallery]', error);
        toastr.error(error.message, 'Lore Gallery');
    }

    worldPage(repo, folder) {
        const id = `${repo.url}|${folder}`;
        if (!this.pages.has(id)) this.pages.set(id, loadWorldPage(repo, folder));
        return this.pages.get(id);
    }

    key(bot, link = this.link) { return `${link}|${bot.key}`; }

    /** What was installed, if it is still in SillyTavern. */
    record(bot, link) {
        if (bot.avatar) return bot;
        const record = this.settings.installed[this.key(bot, link)];
        return findCharacter(record) >= 0 ? record : null;
    }

    async checkUpdates() {
        const used = this.settings.libraries.filter((link) => Object.keys(this.settings.installed).some((k) => k.startsWith(`${link}|`)));
        for (const link of used) {
            try {
                this.noteUpdates(link, await this.library(link));
            } catch (error) {
                console.debug('[Lore Gallery] No update check for', link, error);
            }
        }
    }

    noteUpdates(link, library) {
        for (const bot of library.groups.flatMap((g) => g.bots)) {
            const record = this.record(bot, link);
            this.updates[record && record.id !== bot.id ? 'add' : 'delete'](this.key(bot, link));
        }
        this.showUpdates();
    }

    showUpdates() {
        this.icon.classList.toggle('lg-has-update', this.updates.size > 0);
        this.icon.title = this.updates.size ? `Lore Gallery: ${count(this.updates.size, 'update')}` : 'Lore Gallery';
    }

    /** The character was deleted, here or in SillyTavern. A new one with the same file name is not ours. */
    forget(avatar) {
        const { installed, noPersona } = this.settings;
        if (noPersona.includes(avatar)) noPersona.splice(noPersona.indexOf(avatar), 1);
        for (const key of Object.keys(installed)) {
            if (installed[key].avatar !== avatar) continue;
            delete installed[key];
            this.updates.delete(key);
        }
        this.showUpdates();
        this.save();
    }

    renamed(before, after) {
        for (const record of Object.values(this.settings.installed)) if (record.avatar === before) record.avatar = after;
        const { noPersona } = this.settings;
        if (noPersona.includes(before)) noPersona[noPersona.indexOf(before)] = after;
        this.save();
    }

    // ---- first screen ----

    async home() {
        this.view = 'home';
        this.bot = null;
        const turn = this.turn = {};
        this.panel.scrollTop = 0;
        this.body.replaceChildren(this.header(null), h('p', { className: 'lg-note', role: 'status' }, 'Opening the library…'));
        try {
            const library = await this.library(this.link);
            if (this.turn !== turn) return;
            this.current = library;
            if (!library.mine && this.settings.last !== this.link) {
                this.settings.last = this.link;
                this.save();
            }
            if (!library.mine) this.noteUpdates(this.link, library);
            this.shelves = h('main');
            this.body.replaceChildren(this.header(library), this.shelves);
            this.drawShelves();
        } catch (error) {
            if (this.turn !== turn) return;
            if (error instanceof ClosedFolder) return this.closedFolder();
            this.body.replaceChildren(this.header(null), h('div', { className: 'lg-note' },
                h('p', { role: 'alert' }, error.message),
                h('button', { className: 'lg-link', type: 'button', onclick: () => this.home() }, 'Try again')));
        }
    }

    /** A folder that the browser closed, with the reload of the page or on another device. */
    closedFolder() {
        const { link } = this;
        this.body.replaceChildren(this.header(null), h('div', { className: 'lg-note lg-closed' },
            h('p', null, `This library is the folder “${folderName(link)}” on your device. The browser closes it when the page reloads.`),
            h('button', { className: 'lg-main', type: 'button', onclick: () => this.readAgain(link, true) }, 'Open it again'),
            h('button', { className: 'lg-link', type: 'button', onclick: () => this.removeLibrary() }, 'Remove this library')));
    }

    header(library) {
        const name = (link) => link === MINE ? 'My characters' : link === this.official ? 'Official library' : isFolder(link) ? folderName(link) : parseLink(link).name;
        const tabs = [MINE, ...this.settings.libraries].map((link) => h('button', {
            className: 'lg-pill', type: 'button', ariaPressed: String(link === this.link), title: link === MINE ? 'The characters already in SillyTavern' : isFolder(link) ? 'A folder on your device' : link,
            onclick: () => { this.link = link; this.filter = 'All'; this.search = ''; this.language = ''; this.home(); },
        }, name(link)));
        const search = h('input', {
            type: 'search', id: 'lore_gallery_search', className: 'lg-search', placeholder: 'Search', ariaLabel: 'Search', value: this.search,
            oninput: (e) => { this.search = e.target.value; this.drawShelves(); },
        });
        this.form = h('div');
        this.filters = h('div', { className: 'lg-filters' });
        return h('header', { className: 'lg-pad lg-header' },
            h('div', { className: 'lg-top' },
                h('h2', null, 'Lore Gallery'), tabs,
                h('button', { className: 'lg-link', type: 'button', onclick: () => this.form.firstChild ? this.form.replaceChildren() : this.askLibrary() }, '+ Add a library'),
                library && search),
            this.form, library && this.filters);
    }

    drawFilters() {
        const bots = this.current.groups.flatMap((g) => g.bots);
        const tags = new Map();
        for (const tag of bots.flatMap((b) => b.tags)) tags.set(tag, (tags.get(tag) ?? 0) + 1);
        const updates = bots.filter((b) => this.updates.has(this.key(b))).length;
        const names = ['All'];
        if (!this.current.mine && bots.some((b) => this.record(b))) names.push('Installed');
        if (updates) names.push('Updates');
        names.push(...[...tags].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([tag]) => tag).filter((t) => !names.includes(t)));
        if (!names.includes(this.filter)) this.filter = 'All';
        this.filters.replaceChildren(...names.map((name) => h('button', {
            type: 'button', ariaPressed: String(name === this.filter),
            onclick: () => { this.filter = name; this.drawShelves(); },
        }, name === 'Updates' ? `Updates (${updates})` : name)));

        const languages = languageChoices(bots);
        if (!languages.some(([code]) => code === this.language)) this.language = '';
        if (!languages.length) return;
        const select = h('select', {
            id: 'lore_gallery_language', className: 'lg-language', ariaLabel: 'Language',
            onchange: (e) => { this.language = e.target.value; this.drawShelves(); this.filters.querySelector('select')?.focus(); },
        }, [['', 'All languages'], ...languages].map(([code, name]) => h('option', { value: code }, name)));
        select.value = this.language;
        this.filters.append(select);
    }

    drawShelves() {
        this.drawFilters();
        const words = this.search.trim().toLowerCase();
        const fits = (b) => (this.filter === 'All' || (this.filter === 'Installed' ? this.record(b) : this.filter === 'Updates' ? this.updates.has(this.key(b)) : b.tags.includes(this.filter)))
            && speaks(b, this.language)
            && (!words || [b.name, b.group, b.language && languageName(b.language), ...b.tags].join(' ').toLowerCase().includes(words));
        const { own, shared } = this.current.mine ? { own: this.current.groups, shared: [] } : sections(this.current.groups);
        // The same object each time: it is the key of "Show all".
        const rest = Object.assign(this.current.rest ??= { folder: '', shared: true }, { name: own.length ? 'More worlds' : '', bots: shared });
        const shelves = [...own, rest].map((group) => [group, group.bots.filter(fits)]).filter(([, bots]) => bots.length);
        this.reader.disconnect();
        this.shelves.replaceChildren(...shelves.map(([group, bots]) => this.shelf(group, bots)));
        if (!shelves.length) {
            const empty = !this.current.groups.length;
            this.shelves.append(h('div', { className: 'lg-note' },
                h('p', null, empty && this.current.mine ? 'No character here yet. Install one from a library.' : empty ? 'No character here.' : 'Nobody here matches that.'),
                !empty && h('button', { className: 'lg-link', type: 'button', onclick: () => { this.search = ''; this.filter = 'All'; this.language = ''; this.home(); } }, 'Show everyone')));
        }
        if (this.current.mine) return;
        const extra = [isFolder(this.link) ? h('button', { className: 'lg-link', type: 'button', onclick: () => this.readAgain(this.link, true) }, 'Read the folder again') : h('a', { href: this.current.repo.url, target: '_blank', rel: 'noopener noreferrer' }, 'See the repo of this library')];
        if (this.link !== this.official) extra.push(h('button', { className: 'lg-link', type: 'button', onclick: () => this.removeLibrary() }, 'Remove this library'));
        this.shelves.append(h('footer', { className: 'lg-pad lg-footer' }, extra));
    }

    shelf(group, bots) {
        const { repo } = this.current;
        const shown = this.more.has(group) ? bots : bots.slice(0, PAGE);
        const about = h('p', { className: 'lg-about' });
        const size = h('p', { className: 'lg-soft' }, count(bots.length, 'character'));
        const section = h('section', { className: 'lg-shelf lg-plain' },
            h('div', { className: 'lg-pad lg-world' },
                h('div', { className: 'lg-title' }, group.name && h('h3', null, group.name), about, size),
                h('div', { className: 'lg-row' }, shown.map((bot) => this.card(bot, onDropped(() => section, size, bots), group.shared && bot.world)))));
        if (bots.length > shown.length) {
            section.append(h('div', { className: 'lg-pad' }, h('button', { className: 'lg-link', type: 'button', onclick: () => { this.more.add(group); this.drawShelves(); } }, `Show all ${bots.length}`)));
        }
        this.worldPage(repo, group.folder).then((page) => {
            if (!page) return;
            about.textContent = page.about;
            if (!page.picture) return;
            const map = h('img', { alt: `Picture of ${group.name}`, className: 'lg-map' });
            map.addEventListener('load', () => { section.classList.remove('lg-plain'); section.prepend(map); }, { once: true });
            map.src = page.picture;
        });
        return section;
    }

    /** `world` is shown on the card when the section does not say it. */
    card(bot, dropped, world) {
        const record = this.current.mine ? null : this.record(bot);
        const update = this.updates.has(this.key(bot));
        const picture = h('img', { alt: '', loading: 'lazy' });
        const name = h('span', { className: 'lg-name' }, bot.name);
        const button = h('button', {
            type: 'button', className: 'lg-card', ariaLabel: `${bot.name}${world ? `, from ${world}` : ''}${bot.language ? `, ${languageName(bot.language)}` : ''}${update ? ', update available' : record ? ', installed' : ''}`, onclick: () => this.open(bot),
        }, picture, h('span', { className: 'lg-caption' }, world && h('span', { className: 'lg-from' }, world), name, h('span', { className: 'lg-tags' }, bot.tags.slice(0, 2).join(', '))),
        bot.language && languageBadge(bot.language),
        (record || update) && h('span', { className: `lg-badge${update ? ' lg-badge-update' : ''}` }, update ? 'Update' : 'Installed'));
        if (bot.thumbnail) {
            picture.src = bot.thumbnail;
        } else {
            const { repo } = this.current;
            button.read = async () => {
                try {
                    const file = await loadBot(repo, bot);
                    if (!file.card) { // a picture, not a character
                        for (const group of this.current.groups) group.bots = group.bots.filter((b) => b !== bot);
                        button.remove();
                        dropped(bot);
                        return;
                    }
                    bot.name = name.textContent = file.card.name;
                    if (bot.unread && Array.isArray(file.card.tags)) {
                        const tags = file.card.tags.filter((t) => typeof t === 'string');
                        bot.language = languageFromTags(tags);
                        bot.tags = withoutLanguage(tags, bot.language);
                    }
                    bot.unread = false;
                    if (bot.language) {
                        if (!button.querySelector('.lg-badge-language')) button.append(languageBadge(bot.language));
                        if (document.activeElement?.id !== 'lore_gallery_language') this.drawFilters();
                    }
                    if (!speaks(bot, this.language)) { // the user is looking for another language
                        button.remove();
                        dropped(bot);
                        return;
                    }
                    button.querySelector('.lg-tags').textContent = bot.tags.slice(0, 2).join(', ');
                    button.ariaLabel = world ? `${bot.name}, from ${world}` : bot.name;
                    picture.src = file.picture;
                } catch (error) {
                    button.title = error.message;
                }
            };
            this.reader.observe(button);
        }
        return button;
    }

    // ---- libraries ----

    askLibrary() {
        const input = h('input', { type: 'text', inputMode: 'url', id: 'lore_gallery_link', placeholder: 'https://github.com/name/my-bots', autocomplete: 'off', spellcheck: false });
        const message = h('p', { className: 'lg-soft', role: 'alert' });
        const add = h('button', { type: 'submit', className: 'lg-main' }, 'Add');
        const form = h('form', { className: 'lg-add' },
            h('label', { htmlFor: 'lore_gallery_link' }, 'Paste the link of a repo. Any public GitHub or GitLab repo with character PNGs works.'),
            h('div', null, input, add), message);
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            add.disabled = true;
            message.textContent = 'Looking…';
            try {
                const { url } = parseLink(input.value);
                const library = await this.library(url);
                if (!library.groups.length) throw new Error('This repo holds no PNG images.');
                await this.useLibrary(url);
            } catch (error) {
                message.textContent = error.status === 404 ? 'No public repo there. Check the link.' : error.message;
                add.disabled = false;
            }
        });
        const folder = h('div', { className: 'lg-folder' },
            h('button', { type: 'button', className: 'lg-second', onclick: async () => {
                try {
                    const link = await chooseFolder();
                    if (!link) return;
                    message.textContent = 'Reading the folder…';
                    this.dropLibrary(link);
                    if (!(await this.library(link)).groups.length) {
                        if (!this.settings.libraries.includes(link)) await forgetFolder(link);
                        this.dropLibrary(link);
                        throw new Error('This folder holds no character PNGs.');
                    }
                    await this.useLibrary(link);
                } catch (error) {
                    message.textContent = error.message;
                }
            } }, 'Open a folder…'),
            h('p', { className: 'lg-soft' }, `Or character PNGs on this device, such as the Library folder of Lore Builder. No internet needed. The files stay on your device, and only a character you install is copied to SillyTavern.${remembers() ? '' : ' Your browser may call this an upload, but nothing is sent.'}`));
        form.append(folder);
        this.form.replaceChildren(form);
        input.focus();
    }

    async removeLibrary() {
        const { Popup } = SillyTavern.getContext();
        if (!await Popup.show.confirm('Remove this library?', 'The characters you installed from it stay in SillyTavern, but you no longer see their updates.')) return;
        if (isFolder(this.link)) await forgetFolder(this.link);
        this.dropLibrary(this.link);
        const at = this.settings.libraries.indexOf(this.link);
        if (at >= 0) this.settings.libraries.splice(at, 1);
        for (const key of [...this.updates]) if (key.startsWith(`${this.link}|`)) this.updates.delete(key);
        this.save();
        this.link = this.settings.libraries[0] ?? this.official;
        this.filter = 'All';
        this.language = '';
        this.home();
    }

    // ---- one character ----

    async open(bot) {
        this.view = 'bot';
        this.bot = bot;
        const { repo, groups } = this.current;
        const group = groups.find((g) => g.bots.includes(bot));
        const face = h('img', { className: 'lg-face', alt: `Portrait of ${bot.name}`, src: bot.thumbnail || undefined });
        const line = h('p', { className: 'lg-line' });
        const actions = h('div', { className: 'lg-actions' }, h('p', { className: 'lg-soft', role: 'status' }, 'Reading the character…'));
        const rest = h('div', { className: 'lg-rest' });
        const back = h('button', { type: 'button', className: 'lg-back', onclick: () => this.home() }, '← Gallery');
        const main = h('main', { className: 'lg-pad lg-bot' }, back, h('div', { className: 'lg-two' }, face,
            h('div', { className: 'lg-side' }, h('div', null, h('h2', null, bot.name), line, h('p', { className: 'lg-soft' }, bot.language && h('span', { className: 'lg-spoken' }, languageName(bot.language)), bot.tags.join(', '))), actions, rest)));
        this.body.replaceChildren(main);
        this.panel.scrollTop = 0;
        back.focus({ preventScroll: true });
        const here = () => this.bot === bot && main.isConnected;

        this.worldPage(repo, group?.folder).then((page) => { line.textContent = page?.lines[bot.name] ?? ''; });
        try {
            const file = this.current.mine ? await readMine(bot) : await loadBot(repo, bot);
            if (!here()) return;
            if (!file.card) throw new Error('This image holds no character.');
            face.src = file.picture;
            rest.replaceChildren(...this.about(file.card));
            const book = file.card.character_book?.entries?.length ? file.card.character_book : null;
            if (book) rest.append(await this.world(repo, group, file.card, book));
            if (here()) await this.actions(bot, group, file, actions);
        } catch (error) {
            console.error('[Lore Gallery]', error);
            actions.replaceChildren(h('p', { role: 'alert' }, error.message), h('button', { type: 'button', className: 'lg-link', onclick: () => this.open(bot) }, 'Try again'));
        }
    }

    names(text, card, user = SillyTavern.getContext().name1) {
        return String(text ?? '').replace(/\{\{char\}\}/gi, () => card.name).replace(/\{\{user\}\}/gi, () => user);
    }

    about(card) {
        const parts = [];
        if (card.first_mes) {
            parts.push(h('div', { className: 'lg-message' }, h('strong', null, card.name),
                messageParts(this.names(card.first_mes, card)).map((p) => h('p', null, p.map((t) => h('span', { className: `lg-${t.kind}` }, t.text))))));
        }
        if (card.scenario) parts.push(h('p', null, h('span', { className: 'lg-soft' }, 'Scenario: '), this.names(card.scenario, card)));
        const persona = recommendedPersona(card);
        if (persona) {
            parts.push(h('div', { className: 'lg-persona-card' }, h('p', null, h('span', { className: 'lg-soft' }, 'You play: '), h('strong', null, persona.name || 'someone in particular')),
                persona.description && h('p', null, this.names(persona.description, card, persona.name || undefined))));
        }
        const notes = noteBlocks(this.names(card.creator_notes, card));
        if (notes.length) parts.push(h('div', { className: 'lg-notes' }, h('p', { className: 'lg-soft' }, 'From the author'), notes.map(noteBlock)));
        return parts;
    }

    async world(repo, group, card, book) {
        const page = await this.worldPage(repo, group?.folder);
        const names = book.entries.map((e) => e.name || e.comment || e.keys?.[0]).filter((n) => n && n !== group?.name);
        return h('div', { className: 'lg-inside' },
            page?.picture && h('img', { src: page.picture, alt: `Picture of ${group.name}` }),
            h('div', null, h('h3', null, page && group ? group.name : book.name || `${card.name}'s world`),
                h('p', null, `${list(names, 12)}.`), h('p', { className: 'lg-soft' }, count(book.entries.length, 'World Info entry').replace('entrys', 'entries'))));
    }

    async actions(bot, group, file, box) {
        const { card } = file;
        const first = card.name.split(' ')[0];
        const record = this.record(bot);
        const talk = (text, main = true) => h('button', { type: 'button', className: main ? 'lg-main' : 'lg-second', onclick: () => this.talk(bot) }, text);

        const remove = this.installedKey(bot) && h('button', { type: 'button', className: 'lg-second', onclick: () => this.uninstall(bot, card, box, () => this.actions(bot, group, file, box)) }, 'Uninstall');

        if (!record) {
            const entries = card.character_book?.entries?.length;
            const withWorld = h('input', { type: 'checkbox', checked: true, id: 'lore_gallery_world' });
            box.replaceChildren(...[
                entries && h('label', { className: 'lg-check' }, withWorld, h('span', null, group?.folder ? `Bring ${group.name} along, as World Info` : 'Bring the world along, as World Info')),
                h('button', {
                    type: 'button', className: 'lg-main',
                    onclick: () => this.work(box, `Installing ${card.name}…`, async () => {
                        this.settings.installed[this.key(bot)] = await install(bot, file, withWorld.checked);
                    }, () => this.actions(bot, group, file, box)),
                }, `Install ${first}`)].filter(Boolean));
            return;
        }

        if (this.current.mine) {
            box.replaceChildren(h('div', { className: 'lg-buttons' }, talk(bot.last ? 'Keep chatting' : 'Start chatting'), remove));
            return;
        }

        if (record.id === bot.id) {
            box.replaceChildren(h('p', { role: 'status' }, record.world ? `${first} is in your characters, and the world is in your World Info as “${record.world}”.` : `${first} is in your characters.`), h('div', { className: 'lg-buttons' }, talk('Start chatting'), remove));
            return;
        }

        const news = await compare(record, file);
        const lines = [
            news.fields.length && `Changed: ${list(fieldNames(news.fields))}.`,
            news.entries.added.length && `New in the world: ${list(news.entries.added)}.`,
            news.entries.changed.length && `Rewritten in the world: ${list(news.entries.changed)}.`,
            news.entries.removed.length && `Gone from the world: ${list(news.entries.removed)}.`,
        ].filter(Boolean);
        if (!lines.length) lines.push('The image or small details changed.');
        const mine = [...fieldNames(news.myFields), ...(news.myWorld ? ['World Info'] : [])];
        const keep = h('input', { type: 'checkbox', checked: true, id: 'lore_gallery_keep' });
        box.replaceChildren(...[
            h('div', null, h('strong', null, 'There is a new version'), lines.map((l) => h('p', null, l)), h('p', { className: 'lg-soft' }, 'Your chats stay as they are.')),
            mine.length && h('label', { className: 'lg-check' }, keep, h('span', null, `Keep what you changed yourself: ${list(mine)}`)),
            h('div', { className: 'lg-buttons' }, h('button', {
                type: 'button', className: 'lg-main',
                onclick: () => this.work(box, `Updating ${card.name}…`, async () => {
                    this.settings.installed[this.key(bot)] = await update(record, bot, file, keep.checked);
                }, () => this.actions(bot, group, file, box)),
            }, `Update ${first}`), talk('Keep chatting', false), remove)].filter(Boolean));
    }

    /** Where the record of an installed character is kept. Nothing for a character that did not come from the gallery. */
    installedKey(bot) {
        const { installed } = this.settings;
        if (bot.avatar) return Object.keys(installed).find((key) => installed[key].avatar === bot.avatar);
        return this.record(bot) ? this.key(bot) : undefined;
    }

    async uninstall(bot, card, box, back) {
        if (this.busy) return;
        const { Popup, POPUP_TYPE, POPUP_RESULT, characterId, groupId } = SillyTavern.getContext();
        const key = this.installedKey(bot);
        const record = this.settings.installed[key];
        const check = (id, text, ...notes) => {
            const input = h('input', { type: 'checkbox', id });
            return [input, h('div', { className: 'lg-choice' }, h('label', { htmlFor: id }, input, h('span', null, text)), notes.filter(Boolean).map((note) => h('p', null, note)))];
        };
        try {
            const { world, users, edited } = await beforeUninstall(record);
            const [withWorld, worldChoice] = check('lore_gallery_remove_world', `Delete its world too: “${world}”`,
                users.length && `Also used by ${list(users)}. They would lose it.`,
                edited && 'You changed this world. Your changes would be lost.',
                'A chat you linked to this world yourself would lose it too.');
            const [withChats, chatsChoice] = check('lore_gallery_remove_chats', 'Delete its chats too', 'If you keep them, they come back when you install the character again.');
            const open = characterId !== undefined || groupId;
            const popup = new Popup(h('div', { className: 'lg-uninstall' },
                h('h3', null, `Uninstall ${card.name}?`),
                h('p', null, `The character is deleted from SillyTavern, with any change you made to it.${open ? ' The open chat will close.' : ''}`),
                world && worldChoice, chatsChoice), POPUP_TYPE.CONFIRM, '', { okButton: 'Uninstall', cancelButton: 'Cancel', defaultResult: POPUP_RESULT.NEGATIVE });
            if (await popup.show() !== POPUP_RESULT.AFFIRMATIVE) return;
            const mine = this.current.mine;
            await this.work(box, `Uninstalling ${card.name}…`, async () => {
                // SillyTavern then tells that the character is gone, and forget() does the rest.
                await uninstall(record, { world: withWorld.checked ? world : '', chats: withChats.checked });
            }, () => {
                // Gone also when only the world could not be deleted.
                if (findCharacter(record) >= 0) return back();
                if (mine && this.bot === bot) return this.home();
                return mine ? undefined : back();
            });
        } catch (error) {
            console.error('[Lore Gallery]', error);
            toastr.error(error.message, 'Lore Gallery');
        }
    }

    /** Runs an install, an update or an uninstall, with a moving bar meanwhile. */
    async work(box, text, job, done) {
        if (this.busy) return;
        this.busy = true;
        box.replaceChildren(h('p', { role: 'status' }, text), h('div', { className: 'lg-bar' }, h('div')));
        try {
            await job();
            this.save();
            if (!this.current.mine) this.noteUpdates(this.link, this.current);
            await done();
        } catch (error) {
            console.error('[Lore Gallery]', error);
            toastr.error(error.message, 'Lore Gallery');
            await done();
        } finally {
            this.busy = false;
        }
    }

    async talk(bot) {
        try {
            await openChat(this.record(bot));
            this.close();
        } catch (error) {
            toastr.error(error.message, 'Lore Gallery');
        }
    }
}

/** Called when a PNG of a shelf turns out to be a plain picture: corrects the count, and removes an empty shelf. */
function onDropped(section, size, bots) {
    let left = bots.length;
    return () => {
        size.textContent = count(--left, 'character');
        if (!left) section().remove();
    };
}
