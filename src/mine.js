// The characters that are already in SillyTavern, in the shape of a library. To look at and to open. Those from the gallery can be uninstalled.
const ctx = () => SillyTavern.getContext();

export const MINE = 'mine';

export function myCharacters() {
    const { characters, tags, tagMap } = ctx();
    const names = new Map(tags.map((t) => [t.id, t.name]));
    const bots = characters.map((c) => ({
        avatar: c.avatar,
        key: c.avatar,
        name: c.name,
        group: 'My characters',
        tags: (tagMap[c.avatar] ?? []).map((id) => names.get(id)).filter(Boolean),
        thumbnail: `/characters/${encodeURIComponent(c.avatar)}`,
        last: Number(c.date_last_chat) || 0,
    })).sort((a, b) => b.last - a.last || a.name.localeCompare(b.name));
    return { mine: true, repo: { url: MINE }, groups: bots.length ? [{ name: 'My characters', folder: '', bots }] : [] };
}

/** The whole character, with its World Info in place of the world inside the card: that is what the chat uses. */
export async function readMine(bot) {
    const { characters, unshallowCharacter, loadWorldInfo, getWorldInfoNames } = ctx();
    await unshallowCharacter(characters.findIndex((c) => c.avatar === bot.avatar));
    const card = { ...ctx().characters.find((c) => c.avatar === bot.avatar)?.data };
    if (!card.name) throw new Error('This character is no longer in SillyTavern.');
    const world = card.extensions?.world;
    const info = world && getWorldInfoNames().includes(world) ? await loadWorldInfo(world) : null;
    card.character_book = info ? { name: world, entries: Object.values(info.entries).map((e) => ({ comment: e.comment, keys: e.key })) } : null;
    return { card, picture: bot.thumbnail };
}
