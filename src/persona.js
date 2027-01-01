// Offers to make the persona that the author of a character recommends, when a new chat with it starts.
import { recommendedPersona } from './card.js';
import { h } from './gallery.js';

const ctx = () => SillyTavern.getContext();
// SillyTavern does not offer these to extensions through its context.
const personas = () => import('../../../../personas.js');

const NO_PICTURE = 'img/user-default.png';
const LARGEST = 1024; // pixels, for a picture of the user

/** Any picture the browser can read, as a PNG of a reasonable size. */
async function toPng(file) {
    const picture = await createImageBitmap(file).catch(() => { throw new Error('This file is not a picture.'); });
    const scale = Math.min(1, LARGEST / Math.max(picture.width, picture.height));
    const canvas = h('canvas', { width: Math.max(1, Math.round(picture.width * scale)), height: Math.max(1, Math.round(picture.height * scale)) });
    canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/** Always a new one, also when another persona has the same name. Returns the name of its file. */
async function create(name, description, picture) {
    const { initPersona, getUserAvatars } = await personas();
    const form = new FormData();
    form.append('avatar', new File([picture], 'avatar.png', { type: 'image/png' }));
    form.append('overwrite_name', `${Date.now()}-${name.replace(/[^a-zA-Z0-9]/g, '')}.png`);
    const response = await fetch('/api/avatars/upload', { method: 'POST', headers: ctx().getRequestHeaders({ omitContentType: true }), cache: 'no-cache', body: form });
    if (!response.ok) throw new Error(`SillyTavern refused the picture (${response.status}).`);
    const { path } = await response.json();
    await initPersona(path, name, description, '');
    await getUserAvatars(true, path);
    return path;
}

/** Called when SillyTavern has just made a chat. `silenced`: the characters for which the user does not want to be asked. */
export async function offerPersona(silenced, save) {
    const { Popup, POPUP_TYPE, POPUP_RESULT, characters, characterId, groupId, chatMetadata, powerUserSettings, name1 } = ctx();
    const character = groupId ? undefined : characters[characterId];
    const wanted = character && recommendedPersona(character.data);
    if (!wanted || silenced.includes(character.avatar) || chatMetadata.persona) return;
    const { getConnectedPersonas, setPersonaLockState, setUserAvatar, user_avatar: current } = await personas();
    if (getConnectedPersonas(character.avatar).length) return;

    const mine = Object.entries(powerUserSettings.personas).sort((a, b) => a[1].localeCompare(b[1]));
    const choice = h('select', { id: 'lore_gallery_persona', className: 'text_pole' },
        h('option', { value: '' }, 'A new persona'),
        mine.length && h('optgroup', { label: 'My personas' }, mine.map(([avatar, name]) => h('option', { value: avatar }, name))));
    const name = h('input', { type: 'text', id: 'lore_gallery_persona_name', className: 'text_pole', value: wanted.name, autocomplete: 'off', placeholder: 'The author gave no name' });
    const description = h('textarea', { id: 'lore_gallery_persona_description', className: 'text_pole', rows: 7, value: wanted.description });
    const twin = h('p', { className: 'lg-hint' });
    const picture = h('img', { src: NO_PICTURE, alt: '' });
    const file = h('input', { type: 'file', id: 'lore_gallery_persona_picture', accept: 'image/*' });
    const pick = h('label', { className: 'lg-picture' }, picture, file, h('span', null, 'Choose a picture'));
    const linked = h('input', { type: 'checkbox', id: 'lore_gallery_persona_link', checked: true });
    const others = h('input', { type: 'checkbox', id: 'lore_gallery_persona_others', checked: true });
    const check = (input, text, note) => h('label', { className: 'lg-option' }, input, h('span', null, text, note && h('small', null, note)));
    const keep = !powerUserSettings.default_persona && check(others, `Stay ${name1} in my other chats`, `Makes ${name1} your default persona.`);
    const fields = h('div', { className: 'lg-fields' },
        h('label', { htmlFor: name.id }, 'Name'), name, twin,
        h('label', { htmlFor: description.id }, 'Description'), description);
    const problem = h('p', { className: 'lg-problem', role: 'alert' });
    const form = h('div', { className: 'lg-persona' },
        h('h3', null, 'Who will you be?'),
        h('p', null, `${character.name} was written with someone in mind. Change anything you like, or play one of your own personas.`),
        h('label', { htmlFor: choice.id }, 'Play as'), choice,
        h('div', { className: 'lg-new' }, pick, fields),
        check(linked, `Use it in every chat with ${character.name}`), keep, problem);

    let blob = null, working = false;
    const draw = () => {
        const chosen = choice.value;
        form.classList.toggle('lg-existing', Boolean(chosen));
        if (keep) keep.hidden = chosen === current;
        const same = mine.some(([, other]) => other.trim().toLowerCase() === name.value.trim().toLowerCase());
        twin.textContent = same ? `You already have a persona named ${name.value.trim()}. It stays as it is, and this makes another one.` : '';
        popup.okButton.textContent = chosen ? 'Start' : 'Create and start';
    };
    const start = async () => {
        if (!choice.value && !name.value.trim()) {
            name.focus();
            throw new Error('Give your persona a name.');
        }
        const avatar = choice.value || await create(name.value.trim(), description.value.trim(), blob ?? await (await fetch(NO_PICTURE)).blob());
        // The form stays open when something fails: a second try must not make a second persona.
        if (!choice.value) {
            choice.querySelector('option').after(h('option', { value: avatar }, name.value.trim()));
            choice.value = avatar;
            draw();
        }
        // SillyTavern would show a message for each step. The form has said it all.
        const messages = powerUserSettings.persona_show_notifications;
        powerUserSettings.persona_show_notifications = false;
        try {
            if (keep && others.checked && avatar !== current) await setPersonaLockState(true, 'default');
            await setUserAvatar(avatar, { toastPersonaNameChange: false });
            await setPersonaLockState(true, linked.checked ? 'character' : 'chat');
        } finally {
            powerUserSettings.persona_show_notifications = messages;
            save();
        }
    };
    const popup = new Popup(form, POPUP_TYPE.CONFIRM, '', {
        okButton: 'Create and start', cancelButton: 'Not now', customButtons: [{ text: "Don't ask again", result: POPUP_RESULT.CUSTOM1 }], allowVerticalScrolling: true,
        onClosing: async ({ result }) => {
            if (working) return false;
            if (result !== POPUP_RESULT.AFFIRMATIVE) return true;
            working = true;
            problem.textContent = '';
            try {
                await start();
                return true;
            } catch (error) {
                console.error('[Lore Gallery]', error);
                problem.textContent = error.message;
                return false;
            } finally {
                working = false;
            }
        },
    });
    choice.addEventListener('change', draw);
    name.addEventListener('input', draw);
    file.addEventListener('change', async () => {
        if (!file.files[0]) return;
        problem.textContent = '';
        try {
            blob = await toPng(file.files[0]);
            URL.revokeObjectURL(picture.src);
            picture.src = URL.createObjectURL(blob);
        } catch (error) {
            problem.textContent = error.message;
        }
    });
    draw();
    const answer = await popup.show();
    URL.revokeObjectURL(picture.src);
    if (answer === POPUP_RESULT.CUSTOM1) {
        silenced.push(character.avatar);
        save();
    }
}
