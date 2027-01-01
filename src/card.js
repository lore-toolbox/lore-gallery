// Reads the character card that is stored inside a PNG, and compares cards. No SillyTavern code here.

const utf8 = new TextDecoder();
const latin1 = new TextDecoder('latin1');

/** The card inside a PNG, or null when the image holds none. */
export function readCard(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    if (bytes.length < 8 || view.getUint32(0) !== 0x89504e47) return null;
    const found = {};
    for (let at = 8; at + 12 <= bytes.length;) {
        const size = view.getUint32(at);
        const type = latin1.decode(bytes.subarray(at + 4, at + 8));
        if (at + 12 + size > bytes.length) break;
        if (type === 'tEXt') {
            const chunk = bytes.subarray(at + 8, at + 8 + size);
            const zero = chunk.indexOf(0);
            const key = latin1.decode(chunk.subarray(0, zero)).toLowerCase();
            if (key === 'chara' || key === 'ccv3') found[key] = latin1.decode(chunk.subarray(zero + 1));
        }
        at += 12 + size;
    }
    // The same order as SillyTavern: the V3 chunk wins.
    const text = found.ccv3 || found.chara;
    if (!text) return null;
    try {
        const json = JSON.parse(utf8.decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0))));
        const data = json.data ?? json;
        return typeof data.name === 'string' && data.name.trim() ? data : null;
    } catch {
        return null;
    }
}

/** The parts of a character that people read and edit, with the name to show for each. */
export const FIELDS = {
    description: 'Description',
    personality: 'Personality',
    scenario: 'Scenario',
    first_mes: 'First message',
    mes_example: 'Example messages',
    alternate_greetings: 'Other greetings',
    creator_notes: 'Creator\'s notes',
    system_prompt: 'Main prompt',
    post_history_instructions: 'Post-history instructions',
    depth_prompt: 'Character\'s note',
};

function fieldText(data, field) {
    const value = field === 'depth_prompt' ? data?.extensions?.depth_prompt?.prompt : data?.[field];
    return (Array.isArray(value) ? value.join('\u0000') : String(value ?? '')).replace(/\r\n/g, '\n').trim();
}

/** The same idea for the bytes of a file. */
export function bytesPrint(buffer) {
    const bytes = new Uint8Array(buffer);
    let a = 0x811c9dc5, b = 0x1000193;
    for (let i = 0; i < bytes.length; i++) {
        a = Math.imul(a ^ bytes[i], 0x01000193);
        b = Math.imul(b ^ bytes[i], 0x5bd1e995) ^ (b >>> 13);
    }
    return `${bytes.length}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** A short fingerprint (FNV-1a, 53 bits are plenty here). It only tells "same" from "changed". */
export function fingerprint(text) {
    let a = 0x811c9dc5, b = 0x1000193;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 0x01000193);
        b = Math.imul(b ^ c, 0x5bd1e995);
    }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

export function cardPrints(data) {
    return Object.fromEntries(Object.keys(FIELDS).map((f) => [f, fingerprint(fieldText(data, f))]));
}

/** The fields whose fingerprints differ. */
export function changedFields(before, after) {
    return Object.keys(FIELDS).filter((f) => before[f] !== after[f]);
}

/** Entry name -> fingerprint of what the entry says and when it comes up. Takes World Info as SillyTavern stores it. */
export function worldPrints(world) {
    const prints = {};
    for (const e of Object.values(world?.entries ?? {})) {
        let name = e.comment || e.key?.[0] || 'Entry';
        for (let n = 2; Object.hasOwn(prints, name); n++) name = `${e.comment || e.key?.[0] || 'Entry'} (${n})`;
        prints[name] = fingerprint(JSON.stringify([e.content, e.key, e.keysecondary, !!e.constant, !!e.disable]));
    }
    return prints;
}

export function changedEntries(before, after) {
    return {
        added: Object.keys(after).filter((n) => !Object.hasOwn(before, n)),
        removed: Object.keys(before).filter((n) => !Object.hasOwn(after, n)),
        changed: Object.keys(after).filter((n) => Object.hasOwn(before, n) && before[n] !== after[n]),
    };
}

/** Splits a message into actions (*...*), speech ("...") and the rest. */
export function messageParts(text) {
    return String(text ?? '').split(/\n{2,}|\r\n\r\n/).map((p) => p.trim()).filter(Boolean).map((paragraph) =>
        paragraph.split(/(\*{1,2}[^*]+\*{1,2}|"[^"]+"|“[^”]+”)/).filter(Boolean).map((part) => {
            if (/^\*[^]+\*$/.test(part)) return { kind: 'action', text: part.replace(/^\*+|\*+$/g, '') };
            if (/^["“]/.test(part) && part.length > 1) return { kind: 'speech', text: part };
            return { kind: 'plain', text: part };
        }));
}

/** Bold, italic and links. Everything else stays as it was written. */
const inline = (text) => text.split(/(\*\*(?!\s)[^*\n]+(?<!\s)\*\*|(?<![*\w])\*(?![\s*])[^*\n]+(?<!\s)\*(?![*\w])|!?\[[^\]\n]*\]\([^()\s]+\))/).filter(Boolean).map((part) => {
    const link = /^(!?)\[([^\]]*)\]\((.+)\)$/.exec(part);
    if (link) return !link[1] && /^https?:\/\//i.test(link[3]) ? { kind: 'link', text: link[2] || link[3], url: link[3] } : { kind: 'plain', text: link[2] };
    if (/^\*\*.+\*\*$/.test(part)) return { kind: 'strong', text: part.slice(2, -2) };
    if (/^\*.+\*$/.test(part)) return { kind: 'em', text: part.slice(1, -1) };
    return { kind: 'plain', text: part };
});

/** The notes of an author, without HTML, as titles, lists and paragraphs. The recommended persona is left out: see recommendedPersona. */
export function noteBlocks(notes) {
    const text = String(notes ?? '').replace(/\r\n/g, '\n').replace(PERSONA_SECTION, '\n').replace(/<(style|script)\b[^]*?<\/\1\s*>|<[^>]*>/gi, ' ');
    const blocks = [];
    let last = null; // the list or the paragraph that the next line goes on with
    for (const line of text.split('\n').map((l) => l.trim())) {
        const title = /^#{1,6}\s+(.+?)\s*#*$/.exec(line), item = /^[-*+•]\s+(.+)$/.exec(line);
        if (!line || /^([-*_])(\s*\1){2,}$/.test(line)) last = null;
        else if (title) last = void blocks.push({ kind: 'title', lines: [inline(title[1])] });
        else {
            const kind = item ? 'list' : 'text';
            if (last?.kind !== kind) blocks.push(last = { kind, lines: [] });
            last.lines.push(inline(item ? item[1] : line));
        }
    }
    return blocks;
}

const PERSONA_SECTION = /(?:^|\n)## Recommended persona[^\S\n]*\n([\s\S]*?)(?=\n## |$)/;

/** Who the author suggests to play, with an empty name when none was given. Null when nobody is recommended. */
export function recommendedPersona(card) {
    const apart = card.extensions?.lore_builder_persona;
    const text = (value) => typeof value === 'string' ? value.trim() : '';
    let name = text(apart?.name), description = text(apart?.description);
    if (!name && !description) { // Lore Builder before 0.12 only wrote it in the notes, often with the name on the first line
        const section = PERSONA_SECTION.exec(text(card.creator_notes).replace(/\r\n/g, '\n'))?.[1] ?? '';
        const [, first, rest] = /^\s*Name:[^\S\n]*(\S[^\n]{0,99})(?:\n([\s\S]*))?$/.exec(section) ?? [, '', section];
        [name, description] = [first.trim(), (rest ?? '').trim()];
    }
    return name || description ? { name, description } : null;
}
