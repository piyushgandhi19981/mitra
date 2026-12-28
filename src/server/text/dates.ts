/** Dates in the user's own time zone. Models write local times; the database stores exact moments. */

const parts = (timezone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The local wall-clock time as "2027-01-05 18:00". */
export function toLocal(moment: Date, timezone: string): string {
  const found = Object.fromEntries(parts(timezone).formatToParts(moment).map((part) => [part.type, part.value]));
  return `${found.year}-${found.month}-${found.day} ${found.hour}:${found.minute}`;
}

/** Turns "2027-01-05T18:00" in the given time zone into a moment. A plain date means 9 in the morning. */
export function fromLocal(value: string, timezone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour = "09", minute = "00", offset] = match;
  if (offset) {
    const exact = new Date(value.trim().replace(" ", "T"));
    return Number.isNaN(exact.getTime()) ? null : exact;
  }
  const wall = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  // Rejects dates that do not exist, such as 31 February.
  if (Number.isNaN(wall) || new Date(wall).getUTCDate() !== Number(day) || Number(hour) > 23 || Number(minute) > 59) return null;
  // The offset is looked up twice because it can differ on the two sides of a clock change.
  let guess = wall;
  for (let round = 0; round < 2; round += 1) guess = wall - offsetAt(guess, timezone);
  return new Date(guess);
}

function offsetAt(moment: number, timezone: string): number {
  const local = toLocal(new Date(moment), timezone).replace(" ", "T");
  return Date.parse(`${local}:00Z`) - Math.floor(moment / 60_000) * 60_000;
}
