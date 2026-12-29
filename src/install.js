// Puts a character and its world in SillyTavern, and updates them without losing what the user changed.
import { FIELDS, cardPrints, changedEntries, changedFields, worldPrints } from './card.js';

const ctx = () => SillyTavern.getContext();

async function post(path, body) {
    const form = body instanceof FormData;
    const response = await fetch(path, {
        method: 'POST',
        headers: ctx().getRequestHeaders(form ? { omitContentType: true } : undefined),
        body: form ? body : JSON.stringify(body),
        cache: 'no-cache',
    });
    if (!response.ok) throw new Error(`SillyTavern refused (${response.status}).`);
    return response;
}

const readCharacter = async (avatar) => (await post('/api/characters/get', { avatar_url: avatar })).json();

async function importPng(blob, name, avatar) {
    const form = new FormData();
    form.append('avatar', new File([blob], `${name}.png`, { type: 'image/png' }));
    form.append('file_type', 'png');
    form.append('user_name', ctx().name1);
    if (avatar) form.append('preserved_name', avatar);
    const answer = await (await post('/api/characters/import', form)).json();
    if (answer.error || !answer.file_name) throw new Error('SillyTavern could not read this character.');
    return `${answer.file_name}.png`;
}

const bookOf = (card) => card.character_book?.entries?.length ? card.character_book : null;
const toWorldInfo = (book) => ctx().convertCharacterBook(structuredClone(book));

function freeWorldName(wanted) {
    const taken = new Set(ctx().getWorldInfoNames().map((n) => n.toLowerCase()));
    const base = wanted.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'World';
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    return name;
}

function checkIdle() {
    if (ctx().isGenerating?.()) throw new Error('A reply is being written. Try again when it is finished.');
}

export const findCharacter = (record) => record ? ctx().characters.findIndex((c) => c.avatar === record.avatar) : -1;

export async function openChat(record) {
    const index = findCharacter(record);
    if (index < 0) throw new Error('This character is no longer in SillyTavern.');
    await ctx().selectCharacterById(index);
}

/** Installs a character. Returns the record to keep in the settings. */
export async function install(bot, { blob, card }, withWorld) {
    checkIdle();
    const avatar = await importPng(blob, card.name);
    const book = withWorld ? bookOf(card) : null;
    let world = '', worldState = {};
    if (book) {
        world = freeWorldName(book.name || `${card.name}'s world`);
        const info = toWorldInfo(book);
        await ctx().saveWorldInfo(world, info, true);
        await ctx().updateWorldInfoList();
        worldState = worldPrints(info);
    }
    // Always written: a link to a World Info that only exists at the author's must not stay.
    await post('/api/characters/merge-attributes', { avatar, data: { extensions: { world } } });
    // SillyTavern would ask about the world inside the card. The user has just answered.
    ctx().accountStorage.setItem(`AlertWI_${avatar}`, 'true');
    await ctx().getCharacters();
    const index = ctx().characters.findIndex((c) => c.avatar === avatar);
    if (index >= 0) await ctx().importTags(ctx().characters[index]);
    return { avatar, id: bot.id, name: card.name, world, card: cardPrints((await readCharacter(avatar)).data), entries: worldState };
}

/** What an update would bring, and what the user changed since the install. */
export async function compare(record, { card }) {
    const mine = cardPrints((await readCharacter(record.avatar)).data);
    const theirs = cardPrints(card);
    const book = record.world ? bookOf(card) : null;
    const stored = record.world && ctx().getWorldInfoNames().includes(record.world) ? await ctx().loadWorldInfo(record.world) : null;
    const newEntries = book ? worldPrints(toWorldInfo(book)) : record.entries;
    const edits = stored ? changedEntries(record.entries, worldPrints(stored)) : { added: [], removed: [], changed: [] };
    return {
        fields: changedFields(record.card, theirs),
        entries: changedEntries(record.entries, newEntries),
        myFields: changedFields(record.card, mine),
        myWorld: Object.values(edits).some((list) => list.length > 0),
    };
}

/** Updates a character in place: same file, same chats. With `keepMine`, what the user changed stays. */
export async function update(record, bot, { blob, card }, keepMine) {
    checkIdle();
    const before = await readCharacter(record.avatar);
    const mine = await compare(record, { card });
    await importPng(blob, card.name, record.avatar);
    const prints = cardPrints((await readCharacter(record.avatar)).data);

    const data = { extensions: { world: before.data?.extensions?.world ?? '' } };
    const back = { avatar: record.avatar, chat: before.chat, fav: before.fav, data };
    data.extensions.fav = before.data?.extensions?.fav ?? false;
    if (keepMine) {
        for (const field of mine.myFields) {
            if (field === 'depth_prompt') {
                data.extensions.depth_prompt = before.data.extensions?.depth_prompt;
            } else {
                data[field] = before.data[field];
                if (field === 'creator_notes') back.creatorcomment = before.data[field];
                else if (Object.hasOwn(before, field)) back[field] = before.data[field];
            }
        }
    }
    await post('/api/characters/merge-attributes', back);

    const next = { ...record, id: bot.id, name: card.name, card: prints };
    const book = record.world ? bookOf(card) : null;
    if (book && !(keepMine && mine.myWorld)) {
        const info = toWorldInfo(book);
        await ctx().saveWorldInfo(record.world, info, true);
        await ctx().updateWorldInfoList();
        ctx().reloadWorldInfoEditor(record.world);
        next.entries = worldPrints(info);
    }
    await fetch(ctx().getThumbnailUrl('avatar', record.avatar), { cache: 'reload' }).catch(() => { });
    await ctx().getCharacters();
    return next;
}

export const fieldNames = (fields) => fields.map((f) => FIELDS[f]);
