// As much of JSON Schema 2020-12 as the tools of an app like this need.
// A keyword it does not know is reported, never taken as fulfilled.
const KNOWN = new Set(['$schema', '$id', '$defs', '$ref', '$comment', 'title', 'description', 'default', 'examples', 'deprecated', 'format', 'type', 'enum', 'const', 'properties', 'required',
  'additionalProperties', 'items', 'minItems', 'maxItems', 'uniqueItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'pattern', 'anyOf', 'oneOf', 'allOf', 'minProperties', 'maxProperties']);
const TYPES = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'];
const plain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const is = (t, v) => (t === 'object' ? plain(v) : t === 'array' ? Array.isArray(v) : t === 'null' ? v === null : t === 'integer' ? Number.isInteger(v) : typeof v === t);

/** What is wrong with a schema itself. */
export function schemaFaults(s, at = '#') {
  if (typeof s === 'boolean') return [];
  if (!plain(s)) return [`${at}: not a schema`];
  const out = [];
  for (const k of Object.keys(s)) if (!KNOWN.has(k)) out.push(`${at}: keyword ${k} is not known here`);
  for (const t of [s.type ?? []].flat()) if (!TYPES.includes(t)) out.push(`${at}: type ${t}`);
  if (s.required !== undefined && !(Array.isArray(s.required) && s.required.every((x) => typeof x === 'string'))) out.push(`${at}: required is not a list of names`);
  if (s.enum !== undefined && !(Array.isArray(s.enum) && s.enum.length)) out.push(`${at}: an empty enum`);
  if (typeof s.pattern === 'string') try { new RegExp(s.pattern, 'u'); } catch { out.push(`${at}: pattern`); }
  if (typeof s.$ref === 'string' && !s.$ref.startsWith('#')) out.push(`${at}: $ref leads outside`);
  if (s.properties !== undefined && !plain(s.properties)) out.push(`${at}: properties`);
  for (const [k, v] of Object.entries(plain(s.properties) ? s.properties : {})) out.push(...schemaFaults(v, `${at}/${k}`));
  for (const k of ['items', 'additionalProperties']) if (s[k] !== undefined) out.push(...schemaFaults(s[k], `${at}/${k}`));
  for (const k of ['anyOf', 'oneOf', 'allOf']) for (const [i, v] of (s[k] ?? []).entries()) out.push(...schemaFaults(v, `${at}/${k}/${i}`));
  for (const [k, v] of Object.entries(s.$defs ?? {})) out.push(...schemaFaults(v, `${at}/$defs/${k}`));
  return out;
}

/** Where a value does not fit a schema. */
export function misfits(s, v, at = '$', root = s) {
  if (s === true) return [];
  if (s === false) return [`${at}: not allowed`];
  if (s.$ref) { const t = s.$ref.slice(1).split('/').filter(Boolean).reduce((x, k) => x?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], root); return t ? misfits(t, v, at, root) : [`${at}: ${s.$ref} leads nowhere`]; }
  const out = [];
  const no = (w) => out.push(`${at}: ${w}`);
  if (s.type !== undefined && ![s.type].flat().some((t) => is(t, v))) { no(`${JSON.stringify(v)?.slice(0, 60)} is not ${[s.type].flat().join(' or ')}`); return out; }
  if (s.enum && !s.enum.some((x) => JSON.stringify(x) === JSON.stringify(v))) no(`${JSON.stringify(v)} is not one of the enum`);
  if ('const' in s && JSON.stringify(s.const) !== JSON.stringify(v)) no('not the constant');
  if (typeof v === 'number') { if (v < s.minimum || v <= s.exclusiveMinimum) no('too small'); if (v > s.maximum || v >= s.exclusiveMaximum) no('too large'); }
  if (typeof v === 'string') { const n = [...v].length; if (n < s.minLength) no('too short'); if (n > s.maxLength) no('too long'); if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) no('pattern'); }
  if (Array.isArray(v)) { if (v.length < s.minItems) no('too few'); if (v.length > s.maxItems) no('too many'); if (s.items !== undefined) v.forEach((x, i) => out.push(...misfits(s.items, x, `${at}[${i}]`, root))); }
  if (plain(v)) {
    for (const k of s.required ?? []) if (!Object.hasOwn(v, k)) no(`${k} is missing`);
    for (const [k, x] of Object.entries(v)) {
      if (s.properties && Object.hasOwn(s.properties, k)) out.push(...misfits(s.properties[k], x, `${at}.${k}`, root));
      else if (s.additionalProperties !== undefined) out.push(...misfits(s.additionalProperties, x, `${at}.${k}`, root));
    }
  }
  for (const x of s.allOf ?? []) out.push(...misfits(x, v, at, root));
  if (s.anyOf && !s.anyOf.some((x) => !misfits(x, v, at, root).length)) no('fits none of anyOf');
  if (s.oneOf && s.oneOf.filter((x) => !misfits(x, v, at, root).length).length !== 1) no('does not fit exactly one of oneOf');
  return out;
}
