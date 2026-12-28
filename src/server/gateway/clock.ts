/** Allowances reset at midnight in the provider's own time zone. */

export function startOfDay(zone: string, now = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(now);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const elapsed = (value("hour") * 3600 + value("minute") * 60 + value("second")) * 1000 + now.getMilliseconds();
  return new Date(now.getTime() - elapsed);
}

export const nextReset = (zone: string, now = new Date()): Date => new Date(startOfDay(zone, now).getTime() + 86_400_000);
