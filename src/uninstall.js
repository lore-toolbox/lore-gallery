// Takes an installed character out of SillyTavern, with its world and its chats only if the user asks.
import { changedEntries, worldPrints } from './card.js';

const ctx = () => SillyTavern.getContext();
// SillyTavern does not offer these to extensions through its context.
const script = () => import('../../../../../script.js');
const worldInfo = () => import('../../../../world-info.js');

const fileName = (avatar) => avatar.replace(/\.[^.]+$/, '');

/** What the user should know before choosing. */
export async function beforeUninstall(record) {
    const { characters, chatMetadata, getWorldInfoNames, loadWorldInfo, powerUserSettings } = ctx();
    const world = record.world && getWorldInfoNames().includes(record.world) ? record.world : '';
    if (!world) return { world, users: [], edited: false };

    const { selected_world_info, world_info } = await worldInfo();
    const more = new Set((world_info.charLore ?? []).filter((l) => l.extraBooks?.includes(world)).map((l) => l.name));
    const users = characters
        .filter((c) => c.avatar !== record.avatar && (c.data?.extensions?.world === world || more.has(fileName(c.avatar))))
        .map((c) => c.name);
    for (const [avatar, persona] of Object.entries(powerUserSettings.persona_descriptions ?? {})) {
        if (persona?.lorebook === world) users.push(`${powerUserSettings.personas?.[avatar] ?? avatar} (persona)`);
    }
    if (selected_world_info.includes(world)) users.push('all chats (active World Info)');
    if (chatMetadata?.world_info === world) users.push('the open chat');

    const edits = changedEntries(record.entries, worldPrints(await loadWorldInfo(world)));
    return { world, users, edited: Object.values(edits).some((list) => list.length > 0) };
}

/** Removes every link to a world, then the world. */
async function removeWorld(world) {
    const { characters, getCharacters, getRequestHeaders, powerUserSettings, saveSettingsDebounced } = ctx();
    const { deleteWorldInfo, world_info } = await worldInfo();
    const linked = characters.filter((c) => c.data?.extensions?.world === world);
    if (!await deleteWorldInfo(world)) throw new Error(`The character is gone, but SillyTavern could not delete the World Info “${world}”.`);

    for (const { avatar, name } of linked) {
        const response = await fetch('/api/characters/merge-attributes', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ avatar, data: { extensions: { world: '' } } }),
        });
        if (!response.ok) throw new Error(`The world is gone, but ${name} is still linked to it.`);
    }
    if (world_info.charLore) {
        for (const lore of world_info.charLore) lore.extraBooks = (lore.extraBooks ?? []).filter((name) => name !== world);
        world_info.charLore = world_info.charLore.filter((lore) => lore.extraBooks.length);
    }
    for (const persona of Object.values(powerUserSettings.persona_descriptions ?? {})) {
        if (persona?.lorebook === world) persona.lorebook = '';
    }
    saveSettingsDebounced();
    if (linked.length) await getCharacters();
}

/** Returns false if the user stopped it in a question of SillyTavern itself. */
export async function uninstall(record, { world, chats }) {
    if (ctx().isGenerating?.()) throw new Error('A reply is being written. Try again when it is finished.');
    const { deleteCharacter, setCharacterName } = await script();
    // With no chat open, SillyTavern would warn about losing its own empty "Assistant" chat.
    const { characterId, groupId, chat } = ctx();
    if (characterId === undefined && !groupId && !chat.some((message) => message.is_user)) setCharacterName('');
    if (!await deleteCharacter(record.avatar, { deleteChats: chats })) return false;
    if (world) {
        // The character panel still names the world: SillyTavern would try to save the character that is gone.
        const field = document.getElementById('character_world');
        if (field) field.value = '';
        await removeWorld(world);
    }
    return true;
}
