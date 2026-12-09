// Vehicle-instance keys observed in the Ministry/OVER contracts and normalized
// forms used by the warehouse. Catalog model/engine codes are not serials.
const aliases = new Set([
  'mispar rechev',
  'mispar shilda',
  'misgeret',
  'shilda',
  'mispar tzama',
  'bus license id',
  'mispar manoa',
  'vin',
  'vin normalized',
  'normalized vin',
  'chassis',
  'chassis number',
  'chassis id',
  'vehicle identification number',
  'plate',
  'plate number',
  'license plate',
  'licence plate',
  'vehicle plate',
  'registration number',
  'vehicle registration number',
  'engine serial',
  'engine serial number',
  'engine number',
  'engine key',
  'from plate',
  'to plate',
  'previous plate',
  'old plate',
  'new plate',
  'comparison plate',
  'plate as stored',
  'legacy vin',
  'מספר רישוי',
  'מספר רכב',
  'מספר שלדה',
  'מספר שילדה',
  'מספר מנוע',
]);

export function isVehicleIdentifier(field) {
  return aliases.has(
    field
      .normalize('NFKC')
      .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
      .replace(/[_ -]+/g, ' ')
      .trim()
      .toLowerCase(),
  );
}

const placeholder =
  /^(?:\s*|null|unknown|redacted|synthetic[-_][a-z0-9_-]+|0+)$/i;

function hasIdentityValue(value) {
  if (typeof value === 'string' || typeof value === 'number')
    return (
      !placeholder.test(String(value).trim()) &&
      !(typeof value === 'string' && isVehicleIdentifier(value))
    );
  if (Array.isArray(value)) return value.some(hasIdentityValue);
  return false;
}

function objectHasIdentifiers(root, strict) {
  const values = [root];
  while (values.length) {
    const current = values.pop();
    if (!current || typeof current !== 'object') continue;
    for (const [key, value] of Object.entries(current)) {
      if (isVehicleIdentifier(key) && (strict || hasIdentityValue(value)))
        return true;
      if (value && typeof value === 'object') values.push(value);
    }
  }
  return false;
}

// Delimiters inside quotes and embedded newlines do not alter column indexes.
function* delimitedRows(text, delimiter) {
  let row = [];
  let value = '';
  let quoted = false;
  let afterQuote = false;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        afterQuote = true;
      } else value += char;
      continue;
    }
    if (char === delimiter || char === '\n' || char === '\r') {
      row.push(value.trim());
      value = '';
      afterQuote = false;
      if (char !== delimiter) {
        if (char === '\r' && text[i + 1] === '\n') i++;
        yield row;
        row = [];
      }
    } else if (char === '"' && !value && !afterQuote) {
      quoted = true;
    } else if (afterQuote) {
      if (!/\s/.test(char)) throw new Error('Malformed delimited data');
    } else value += char;
  }
  if (quoted) throw new Error('Malformed delimited data');
  if (row.length || value || afterQuote) yield [...row, value.trim()];
}

function headerDelimiter(text) {
  const candidates = [',', ';', '\t'];
  const found = [0, 0, 0];
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (!quoted && (char === '\r' || char === '\n')) break;
    if (!quoted) {
      const index = candidates.indexOf(char);
      if (index !== -1) found[index]++;
    }
  }
  return candidates[found.indexOf(Math.max(...found))];
}

function tableHasIdentifiers(text, strict, delimiter) {
  const rows = delimitedRows(text, delimiter);
  const header = rows.next().value ?? [];
  const columns = header.flatMap((field, i) =>
    isVehicleIdentifier(field) ? [i] : [],
  );
  if (!columns.length) return false;
  if (strict) return true;
  for (const row of rows) {
    if (columns.some((i) => hasIdentityValue(row[i]))) return true;
  }
  return false;
}

function decodeJsString(value) {
  return value.replace(
    /\\(?:u\{([\da-f]{1,6})\}|u([\da-f]{4})|x([\da-f]{2})|([\s\S]))/gi,
    (_, point, wide, short, plain) => {
      const ordinal = Number.parseInt(point ?? wide ?? short, 16);
      if (Number.isFinite(ordinal) && ordinal <= 0x10ffff)
        return String.fromCodePoint(ordinal);
      return { n: '\n', r: '\r', t: '\t', '\n': '' }[plain] ?? plain ?? '';
    },
  );
}

// This is a lexical literal check, not a JavaScript evaluator. Inspect property
// declarations but leave dynamic bindings and schema label maps alone.
// Comments, string contents and raw template text are never tokenized as code.
function scriptHasIdentifiers(text) {
  const lexer =
    /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60|[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*(?:\\u(?:\{[\da-f]{1,6}\}|[\da-f]{4})[$_\p{ID_Continue}]*)*|\\u(?:\{[\da-f]{1,6}\}|[\da-f]{4})[$_\p{ID_Continue}]*|-?(?:0[xXbBoO][a-f\d_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?)(?:n)?|[^\s]/gu;
  let state = 0;
  let identityArrayDepth = 0;
  let skipExpressionDepth = 0;
  let arrayElementStart = false;
  for (const [token] of text.matchAll(lexer)) {
    if (token.startsWith('//') || token.startsWith('/*')) continue;
    const quoted = /^["'\x60]/.test(token);
    const value = quoted
      ? decodeJsString(token.slice(1, -1))
      : decodeJsString(token);
    const identityLiteral =
      (quoted && !token.includes('\${') && hasIdentityValue(value)) ||
      (/^-?\d/.test(token) && hasIdentityValue(token));
    if (state === 3 && identityLiteral) return true;
    if (identityArrayDepth) {
      if (skipExpressionDepth) {
        if ('([{'.includes(token)) skipExpressionDepth++;
        if (')]}'.includes(token)) skipExpressionDepth--;
      } else if (token === ']') {
        identityArrayDepth--;
        arrayElementStart = false;
      } else if (token === '[') {
        identityArrayDepth++;
        arrayElementStart = true;
      } else if (token === ',') {
        arrayElementStart = true;
      } else {
        if (arrayElementStart && identityLiteral) return true;
        arrayElementStart = false;
        if (token === '(' || token === '{') skipExpressionDepth = 1;
      }
    } else if (state === 3 && token === '[') {
      identityArrayDepth = 1;
      arrayElementStart = true;
    }
    state =
      token === '{' || token === ','
        ? 1
        : state === 1 && isVehicleIdentifier(value)
          ? 2
          : state === 2 && token === ':'
            ? 3
            : 0;
  }
  return false;
}

function entityDecode(value) {
  return value.replace(
    /&(?:#(x[\da-f]+|\d+)|([a-z]+));/gi,
    (source, num, named) => {
      if (!num)
        return (
          { amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>' }[
            named.toLowerCase()
          ] ?? source
        );
      const ordinal = num.toLowerCase().startsWith('x')
        ? Number.parseInt(num.slice(1), 16)
        : Number(num);
      return ordinal > 0 && ordinal <= 0x10ffff
        ? String.fromCodePoint(ordinal)
        : source;
    },
  );
}

const htmlAttributes =
  /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g;

function htmlHasIdentifiers(text, strict, template = false) {
  const body = text.replace(/<!--[\s\S]*?-->/g, '');
  for (const [, attrs, content] of body.matchAll(
    /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
  )) {
    const type = [...attrs.matchAll(htmlAttributes)].find(
      ([, name]) => name.toLowerCase() === 'type',
    );
    const media = (type?.[2] ?? type?.[3] ?? type?.[4] ?? '').toLowerCase();
    if (media === 'application/jsonl' || media === 'application/x-ndjson') {
      if (jsonLinesHaveIdentifiers(content, strict)) return true;
    } else if (
      media === 'application/json' ||
      media === 'application/ld+json'
    ) {
      if (content.trim() && jsonHasIdentifiers(content, strict)) return true;
    } else if (scriptHasIdentifiers(content)) return true;
  }
  const markup = body.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
  for (const [, attrs] of markup.matchAll(
    /<[a-z][a-z\d:-]*\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi,
  )) {
    for (const [, field, d, s, u] of attrs.matchAll(htmlAttributes)) {
      const literal = d ?? s ?? u;
      if (literal === undefined) continue;
      // Astro's unquoted expressions are evaluated by the build; inspect the
      // resulting literal only in emitted HTML instead of parsing template code as JSON.
      if (
        template &&
        d === undefined &&
        s === undefined &&
        literal.startsWith('{')
      )
        continue;
      const name = field.toLowerCase();
      const value = entityDecode(literal);
      if (
        name.startsWith('data-') &&
        isVehicleIdentifier(name.slice(5)) &&
        hasIdentityValue(value)
      )
        return true;
      if (
        (name.startsWith('data-') || name === 'props') &&
        /^\s*[\[{]/.test(value)
      ) {
        if (jsonHasIdentifiers(value, strict)) return true;
      }
    }
  }
  for (const [table] of markup.matchAll(
    /<table\b[^>]*>[\s\S]*?<\/table\s*>/gi,
  )) {
    let columns = [];
    for (const [row] of table.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr\s*>/gi)) {
      const cells = [...row.matchAll(/<(th|td)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)];
      if (
        cells.length &&
        cells.every(([, tag]) => tag.toLowerCase() === 'th')
      ) {
        columns = cells.flatMap(([, tag, cell], i) =>
          tag.toLowerCase() === 'th' &&
          isVehicleIdentifier(entityDecode(cell.replace(/<[^>]*>/g, '')))
            ? [i]
            : [],
        );
      }
      if (
        columns.some(
          (i) =>
            cells[i]?.[1].toLowerCase() === 'td' &&
            hasIdentityValue(entityDecode(cells[i][2].replace(/<[^>]*>/g, ''))),
        )
      )
        return true;
    }
  }
  return false;
}

function jsonHasIdentifiers(text, strict) {
  return objectHasIdentifiers(JSON.parse(text.replace(/^\uFEFF/, '')), strict);
}

function jsonLinesHaveIdentifiers(text, strict) {
  return text
    .split(/\r?\n/)
    .some((line) => line.trim() && jsonHasIdentifiers(line, strict));
}

export function containsVehicleIdentifiers(
  path,
  text,
  { strict = false } = {},
) {
  if (/\.json$/i.test(path)) return jsonHasIdentifiers(text, strict);
  if (/\.(?:jsonl|ndjson)$/i.test(path))
    return jsonLinesHaveIdentifiers(text, strict);
  if (/\.tsv$/i.test(path)) return tableHasIdentifiers(text, strict, '\t');
  if (/\.csv$/i.test(path)) {
    return tableHasIdentifiers(text, strict, headerDelimiter(text));
  }
  if (/\.astro$/i.test(path)) {
    const frontmatter = text.match(
      /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/,
    )?.[1];
    return (
      Boolean(frontmatter && scriptHasIdentifiers(frontmatter)) ||
      htmlHasIdentifiers(text, strict, true)
    );
  }
  if (/\.(?:html?|svg)$/i.test(path)) return htmlHasIdentifiers(text, strict);
  if (/\.(?:[cm]?[jt]s|tsx|jsx)$/i.test(path))
    return scriptHasIdentifiers(text);
  if (/\.(?:txt|data|bin|log)$/i.test(path) && /^\s*[\[{]/.test(text)) {
    // Retain detection in valid JSON carried under a plain-text filename.
    try {
      return jsonHasIdentifiers(text, strict);
    } catch {
      return false;
    }
  }
  return false;
}

export function hasUnexpectedCsvRows(text) {
  const rows = delimitedRows(text, ',');
  const width = rows.next().value?.length ?? 0;
  for (const row of rows) {
    if (row.length !== width) return true;
  }
  return false;
}
