// The language of a character: a code such as "fr" in the library, a name such as "French" on the screen.

const nameIn = (code, locale) => {
    try {
        return new Intl.DisplayNames([locale], { type: 'language', fallback: 'none' }).of(code) ?? '';
    } catch {
        return '';
    }
};

/** The code as it should be written, or nothing when it is not the code of a known language. */
export function languageCode(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
        const [code] = Intl.getCanonicalLocales(value.trim().replace(/_/g, '-'));
        return nameIn(code, 'en') ? code : '';
    } catch {
        return '';
    }
}

export const languageName = (code) => nameIn(code, 'en');

// The languages Lore Builder offers. Inside a PNG, the language is only a tag with its name.
const OFFERED = 'en ar zh cs nl fil fr de el hi hu id it ja ko pl pt ro ru es sv th tr uk vi'.split(' ');
const byName = new Map(OFFERED.flatMap((code) => [[nameIn(code, 'en').toLowerCase(), code], [nameIn(code, code).toLowerCase(), code]]));
byName.set('bahasa indonesia', 'id'); // browsers only say "Indonesia"

/** The language named by the tags of a card, or nothing. */
export const languageFromTags = (tags) => tags.map((tag) => byName.get(tag.trim().toLowerCase())).find(Boolean) ?? '';

/** The tags without the language, which is shown on its own. */
export function withoutLanguage(tags, code) {
    if (!code) return tags;
    const names = [code, nameIn(code, 'en'), nameIn(code, code)].map((n) => n.toLowerCase());
    return tags.filter((tag) => !names.includes(tag.trim().toLowerCase()));
}

/** The languages to offer as a filter, by name. None when there is nothing to choose between. */
export function languageChoices(bots) {
    const codes = [...new Set(bots.map((b) => b.language).filter(Boolean))];
    if (codes.length < 2) return [];
    const choices = codes.map((code) => [code, languageName(code)]).sort((a, b) => a[1].localeCompare(b[1]));
    if (bots.some((b) => !b.language)) choices.push([UNKNOWN, 'Not specified']);
    return choices;
}

export const UNKNOWN = '?';
/** A PNG that is not read yet may speak anything: it stays until it is. */
export const speaks = (bot, choice) => !choice || bot.unread || (choice === UNKNOWN ? !bot.language : bot.language === choice);
