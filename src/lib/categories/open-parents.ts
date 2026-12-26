// Issue #200: the expanded parents of the Categories list, from the URL (?open=id,id). The list keeps this in every link, so
// a drawer and a period change leave it as it was. Anything that is not a category id is dropped; the database checks ownership.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_OPEN = 200;

export function parseOpenParents(value: string): string[] {
  if (value === "") return [];
  const ids: string[] = [];
  for (const part of value.split(",")) {
    if (!UUID_PATTERN.test(part) || ids.includes(part)) continue;
    ids.push(part.toLowerCase());
    if (ids.length === MAX_OPEN) break;
  }
  return ids;
}
