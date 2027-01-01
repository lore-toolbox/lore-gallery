# Lore Gallery

A gallery for [SillyTavern](https://github.com/SillyTavern/SillyTavern). Browse characters together with the worlds they live in, install them in one click, and start chatting.

![The gallery, with the world of Brackenhold and its two characters](docs/gallery.jpg)

- **Characters come with their world.** The world goes into your World Info and is linked to the character. Untick it if you only want the character.
- **Updates.** When the author publishes a new version, the map icon shows a dot. You see what changed before you update. Your chats stay, and so does what you edited yourself, unless you say otherwise.
- **Any library.** Paste the link of a public GitHub or GitLab repo that holds character PNGs. It does not need anything special.
- **Your own folder.** No git and no internet? **+ Add a library > Open a folder…** shows the character PNGs of a folder on your device, such as the Library folder of [Lore Builder](https://github.com/lore-toolbox/lore-builder).
- **Languages.** A badge shows the language of a character when its author gave one, in the library or as a tag such as "French". With two languages or more, you can filter on it.
- **My characters.** The characters you already have, in the same gallery. Click one to open its chat.
- **Recommended personas.** Some characters are written for someone in particular to play. When you start a new chat with one, a form offers to make that persona, already filled in. Change it, play one of your own, or say no.
- It takes the colours of your SillyTavern theme, and works on a phone.

## Install

You need SillyTavern 1.20 or newer.

1. In SillyTavern, open **Extensions** (the cubes icon) and click **Install extension**.
2. Paste `https://github.com/lore-toolbox/lore-gallery` and confirm.
3. Click the new **map icon** in the top bar.

![A character, with a light theme](docs/character-light.jpg)

## Share your own characters

Put your character PNGs in a public GitHub or GitLab repo and share its link. That is all. Folders become groups.

For maps, texts and tags like in the pictures above, make your worlds with [Lore Builder](https://github.com/lore-toolbox/lore-builder), a free tool that publishes such a library for you. The [official library](https://github.com/lore-toolbox/lore-library) is an example.

## What it sends, and where

Nothing about you, your chats or your characters. It only downloads public files from GitHub or GitLab: when you open a library, and when SillyTavern starts, to look for updates of the characters you installed from it. No account, no key, no server plugin, no tracking. A folder of your device is only read in the page: a character goes to SillyTavern when you install it.

The characters are made by other people. Read them before you chat, like any card you download.

## Good to know

- Each installed character gets its own World Info, named by its author. If you already have one with that name, yours is left alone and the new one gets a number.
- **Uninstall** is on the page of every character you installed from the gallery. It asks first, and keeps the world and the chats unless you tick them. Deleting the character in SillyTavern as usual works too.
- The form for a recommended persona also works for characters you imported yourself, if Lore Builder made them. It never changes your other personas, and no longer asks once a persona is linked to the character. **Don't ask again** lasts until you delete the character.
- Chats you keep belong to the file name of the character. They come back when you install it again, but another character with the same name would find them too.
- Browsers close a folder when the page reloads. Chrome and Edge can open it again with one click when SillyTavern runs on the same computer or on https. In Firefox, Safari and Brave, you choose it again.
- GitHub allows 60 lists an hour for repos without an index. If you see "Too many requests for now", wait a little.

Problems and ideas: [open an issue](https://github.com/lore-toolbox/lore-gallery/issues).

## For developers

Plain JavaScript modules, no build step. `npm test` runs the tests (Node 20 or newer).

## License

[Beerware](LICENSE). The title font is [Alegreya](https://github.com/huertatipografica/Alegreya), under the [SIL Open Font License](fonts/OFL.txt).
