// Parses FAYLO_ALLOWED_DEV_ORIGINS into Next's `allowedDevOrigins` list.
// Next matches only the hostname of a request's Origin, so each entry must be a bare hostname
// (optionally with `*` or a leading `**` wildcard). Anything else would silently never match.

export const ALLOWED_DEV_ORIGINS_ENV = "FAYLO_ALLOWED_DEV_ORIGINS";

const LABEL = /^[a-z0-9-]+$/;

function isValidEntry(entry: string): boolean {
  const labels = entry.split(".");
  return labels.every((label, index) => {
    if (label === "*") return true;
    if (label === "**") return index === 0;
    return LABEL.test(label);
  });
}

export function parseAllowedDevOrigins(raw: string | undefined): string[] | undefined {
  const entries = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) return undefined;

  return entries.map((entry) => {
    const hostname = entry.toLowerCase();
    if (!isValidEntry(hostname)) {
      throw new Error(
        `${ALLOWED_DEV_ORIGINS_ENV}: "${entry}" is not a bare hostname. ` +
          "Use the hostname only, with no scheme (https://), port (:3200), path, or spaces, " +
          "for example your-machine.your-tailnet.ts.net.",
      );
    }
    return hostname;
  });
}
