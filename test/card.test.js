import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytesPrint, cardPrints, changedEntries, changedFields, messageParts, noteBlocks, recommendedPersona, readCard, worldPrints } from '../src/card.js';
import { UNKNOWN, languageChoices, languageCode, languageFromTags, languageName, speaks, withoutLanguage } from '../src/language.js';
import { OFFICIAL, parseLink, readWorldPage, sections, withCurrentLinks } from '../src/library.js';

function png(chunks) {
    const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
    for (const [type, data] of [...chunks, ['IEND', Buffer.alloc(0)]]) {
        const size = Buffer.alloc(4);
        size.writeUInt32BE(data.length);
        parts.push(size, Buffer.from(type), data, Buffer.alloc(4));
    }
    const all = Buffer.concat(parts);
    return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}
const chunk = (key, json) => ['tEXt', Buffer.from(`${key}\0${Buffer.from(JSON.stringify(json)).toString('base64')}`, 'latin1')];

test('reads a card, V3 first, accents included', () => {
    assert.equal(readCard(png([chunk('chara', { data: { name: 'Zoé' } })])).name, 'Zoé');
    assert.equal(readCard(png([chunk('chara', { data: { name: 'Old' } }), chunk('ccv3', { data: { name: 'New' } })])).name, 'New');
    assert.equal(readCard(png([chunk('chara', { name: 'V1' })])).name, 'V1');
});
test('a picture, a cut file and nonsense are not cards', () => {
    assert.equal(readCard(png([])), null);
    assert.equal(readCard(png([chunk('chara', { data: {} })])), null);
    assert.equal(readCard(png([chunk('chara', { data: { name: 'A' } })]).slice(0, 40)), null);
    assert.equal(readCard(new ArrayBuffer(3)), null);
});
test('finds what changed in a card and in a world', () => {
    const a = { first_mes: 'Hi\r\nyou', extensions: { depth_prompt: { prompt: 'x' } } };
    assert.deepEqual(changedFields(cardPrints(a), cardPrints({ ...a, first_mes: 'Hi\nyou' })), []);
    assert.deepEqual(changedFields(cardPrints(a), cardPrints({ first_mes: 'Yo', extensions: { depth_prompt: { prompt: 'y' } } })), ['first_mes', 'depth_prompt']);
    const world = (...e) => worldPrints({ entries: Object.fromEntries(e.map(([comment, content], i) => [i, { comment, content, key: [] }])) });
    assert.deepEqual(changedEntries(world(['A', '1'], ['B', '1']), world(['A', '2'], ['C', '1'])), { added: ['C'], removed: ['B'], changed: ['A'] });
});
test('splits actions and speech', () => {
    assert.deepEqual(messageParts('*He waves.* "Hello," he says.').at(0).map((p) => p.kind), ['action', 'plain', 'speech', 'plain']);
});
test('understands links', () => {
    assert.equal(parseLink('github.com/a/b.git').url, 'https://github.com/a/b');
    assert.equal(parseLink('https://github.com/a/b/tree/dev').branch, 'dev');
    assert.equal(parseLink('https://gitlab.com/g/sub/b/-/tree/dev').project, 'g/sub/b');
    for (const bad of ['', 'hello', 'https://example.com/a/b', 'https://github.com/a']) assert.throws(() => parseLink(bad));
});
test('reads the page of a world', () => {
    const page = readWorldPage('# Town\n\nA *small* town.\n\n![Map](images/map.jpg)\n\n## Who\n\n### Ann\n\n![Ann](a.png)\n\n<!-- get -->\n\n[**Download**](x) · 3 cards\n\n<!-- /get -->\n\nShe sells hats.\n\nTags: x');
    assert.deepEqual(page, { about: 'A small town.', picture: 'images/map.jpg', lines: { Ann: 'She sells hats.' } });
});

test('languages: known codes only, filter from two languages on, tag not repeated', () => {
    assert.equal(languageCode('FR'), 'fr');
    assert.equal(languageCode('pt_br'), 'pt-BR');
    for (const wrong of ['', 'French!', 'xx', 3, undefined]) assert.equal(languageCode(wrong), '');
    assert.equal(languageName('fr'), 'French');
    assert.deepEqual(withoutLanguage(['Comedy', 'French', 'Français'], 'fr'), ['Comedy']);
    assert.deepEqual(languageChoices([{ language: 'fr' }, { language: '' }]), []);
    assert.deepEqual(languageChoices([{ language: 'fr' }, { language: '' }, { language: 'en' }]).map((c) => c[1]), ['English', 'French', 'Not specified']);
    assert.equal(languageFromTags(['Comedy', 'français', 'English']), 'fr');
    assert.equal(languageFromTags(['Bahasa Indonesia']), 'id');
    assert.equal(languageFromTags(['Adventure']), '');
    assert.ok(speaks({ language: '', unread: true }, 'en'));
    assert.ok(speaks({ language: '' }, UNKNOWN) && speaks({ language: 'fr' }, '') && !speaks({ language: 'fr' }, 'en'));
});

test('files: the same bytes have the same fingerprint, a changed one has not', () => {
    const file = new Uint8Array(1000).fill(7);
    const before = bytesPrint(file.buffer);
    assert.equal(bytesPrint(file.slice().buffer), before);
    file[999] = 8;
    assert.notEqual(bytesPrint(file.buffer), before);
});

test('worlds with one character share a section, unless they have a page or are the only one', () => {
    const group = (name, size, folder = '') => ({ name, folder, bots: Array.from({ length: size }, (_, i) => `${name}${i}`) });
    const [a, b, c, page] = [group('a', 2), group('b', 1), group('c', 1), group('page', 1, 'page')];
    assert.deepEqual(sections([b, a, page, c]), { own: [a, page], shared: ['b0', 'c0'] });
    assert.deepEqual(sections([a, b]), { own: [a, b], shared: [] });
    assert.deepEqual(sections([b, c]), { own: [], shared: ['b0', 'c0'] });
});

test('the former addresses of the official library lead to the one of today', () => {
    const [first, second] = ['https://github.com/vmorsiani/lore-builder-library', 'https://github.com/lore-toolbox/lore-builder-library'];
    const other = 'https://github.com/a/lore-builder-library';
    assert.deepEqual(withCurrentLinks({ libraries: [first, other, second], installed: { [`${first}|x`]: 1, [`${second}|y`]: 2, [`${other}|z`]: 3 }, last: second }),
        { libraries: [OFFICIAL, other], installed: { [`${OFFICIAL}|x`]: 1, [`${OFFICIAL}|y`]: 2, [`${other}|z`]: 3 }, last: OFFICIAL });
    assert.deepEqual(withCurrentLinks({ libraries: [OFFICIAL], installed: { [`${OFFICIAL}|x`]: 2, [`${second}|x`]: 1 } }), { libraries: [OFFICIAL], installed: { [`${OFFICIAL}|x`]: 2 } });
    for (const link of [first, `${second}.git`, `${second}/`]) assert.equal(parseLink(link).url, OFFICIAL);
    assert.equal(parseLink(`${second}-2`).url, `${second}-2`);
});

test('the recommended persona is read from its own field, or from the notes of the creator', () => {
    const notes = (creator_notes) => recommendedPersona({ creator_notes, extensions: {} });
    assert.deepEqual(recommendedPersona({ creator_notes: '## Recommended persona\n\nName: Old', extensions: { lore_builder_persona: { name: ' Tess ', description: 'A cartographer.' } } }), { name: 'Tess', description: 'A cartographer.' });
    assert.deepEqual(recommendedPersona({ extensions: { lore_builder_persona: { name: '', description: 'A cartographer.' } } }), { name: '', description: 'A cartographer.' });
    assert.deepEqual(notes('Best at night.\n\n## Recommended persona\n\nName: Tess\nAge: 30\n\nA cartographer.\n\n## Recommended settings for SillyTavern\n\nHot'), { name: 'Tess', description: 'Age: 30\n\nA cartographer.' });
    assert.deepEqual(notes('## Recommended persona\r\n\r\nA cartographer.\r\nName: unknown'), { name: '', description: 'A cartographer.\nName: unknown' });
    assert.deepEqual(notes('## Recommended persona\n\nName: Tess'), { name: 'Tess', description: '' });
    for (const none of ['', 'Best at night.', '## Recommended persona\n\n']) assert.equal(notes(none), null);
    assert.equal(recommendedPersona({}), null);
});

test('the notes of an author become titles, lists and paragraphs, without HTML or the persona', () => {
    const plain = (text) => ({ kind: 'plain', text });
    const notes = '<style>.a { color: red }\n</style># Hello\r\n**Slow** burn, *dark*.\nSecond <img src=x onerror=alert(1)>line\n\n- one\n- [two](https://example.com/a)\n---\n[bad](javascript:alert) ![pic](https://example.com/p.png)\n\n## Recommended persona\n\nName: Tess\n\nAge: 27\n\n## Recommended settings for SillyTavern\n\n2 * 3 * 4';
    assert.deepEqual(noteBlocks(notes), [
        { kind: 'title', lines: [[plain('Hello')]] },
        { kind: 'text', lines: [[{ kind: 'strong', text: 'Slow' }, plain(' burn, '), { kind: 'em', text: 'dark' }, plain('.')], [plain('Second  line')]] },
        { kind: 'list', lines: [[plain('one')], [{ kind: 'link', text: 'two', url: 'https://example.com/a' }]] },
        { kind: 'text', lines: [[plain('bad'), plain(' '), plain('pic')]] },
        { kind: 'title', lines: [[plain('Recommended settings for SillyTavern')]] },
        { kind: 'text', lines: [[plain('2 * 3 * 4')]] },
    ]);
    assert.deepEqual(noteBlocks('## Recommended persona\n\nName: Tess'), []);
    assert.deepEqual(noteBlocks(undefined), []);
});
