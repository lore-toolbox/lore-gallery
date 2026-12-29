// Lore Gallery: browse characters and their worlds from git libraries, and install them.
import { forgetAllFolders } from './src/folder.js';
import { Gallery } from './src/gallery.js';

const NAME = 'lore_gallery';
const OFFICIAL = 'https://github.com/lore-toolbox/lore-builder-library';

function loadSettings() {
    const { extensionSettings } = SillyTavern.getContext();
    // installed: "<library>|<character>" -> what was installed, see src/install.js
    const settings = extensionSettings[NAME] = Object.assign({ libraries: [OFFICIAL], installed: {} }, extensionSettings[NAME]);
    // The official library moved to this address on 2026-12-29. Keeps what was installed from the old one.
    const moved = (text) => text.replace(/^https:\/\/github\.com\/vmorsiani\/lore-builder-library(?=$|\|)/, OFFICIAL);
    settings.libraries = [...new Set(settings.libraries.map(moved))];
    settings.installed = Object.fromEntries(Object.entries(settings.installed).map(([key, record]) => [moved(key), record]));
    return settings;
}

function addButton(gallery) {
    const holder = document.createElement('div');
    holder.id = 'lore_gallery_holder';
    holder.className = 'drawer';
    const toggle = document.createElement('div');
    toggle.className = 'drawer-header';
    const icon = document.createElement('div');
    icon.id = 'lore_gallery_icon';
    icon.className = 'drawer-icon fa-solid fa-map fa-fw closedIcon interactable';
    icon.title = 'Lore Gallery';
    icon.tabIndex = 0;
    icon.setAttribute('role', 'button');
    toggle.append(icon);
    holder.append(toggle, gallery.panel);
    document.getElementById('rightNavHolder').before(holder);
    icon.addEventListener('click', () => gallery.toggle());
    gallery.icon = icon;
}

const { eventSource, event_types, saveSettingsDebounced } = SillyTavern.getContext();

eventSource.once(event_types.APP_READY, () => {
    const gallery = new Gallery(loadSettings(), saveSettingsDebounced, OFFICIAL);
    addButton(gallery);
    eventSource.on(event_types.CHARACTER_DELETED, ({ character }) => gallery.forget(character.avatar));
    eventSource.on(event_types.CHARACTER_RENAMED, (before, after) => gallery.renamed(before, after));
    // Not awaited: SillyTavern does not have to wait for a library.
    setTimeout(() => gallery.checkUpdates(), 3000);
});

/** "Clean extension data": forgets the libraries. The characters stay. */
export function onClean() {
    delete SillyTavern.getContext().extensionSettings[NAME];
    forgetAllFolders();
    saveSettingsDebounced();
}
