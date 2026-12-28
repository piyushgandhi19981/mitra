import "server-only";
import { z } from "zod";
import { AppError } from "../errors";
import { getJson, withQuery } from "./http";
import indiaHolidays from "./india-holidays.json";

/** Weather, exchange rates, public holidays and research papers from open data services without keys. */

/* ------------------------------------------------------- places, weather */

export interface Place {
  name: string;
  region: string;
  country: string;
  latitude: number;
  longitude: number;
  timezone: string;
}

const geocoding = z.object({
  results: z.array(z.object({ name: z.string(), latitude: z.number(), longitude: z.number(), country: z.string().default(""), admin1: z.string().default(""), timezone: z.string().default("auto") })).default([]),
});

export async function findPlace(name: string, signal: AbortSignal): Promise<Place> {
  // "Jaipur, Rajasthan, India" is searched as "Jaipur"; the rest picks the right one of several matches.
  const [city = name, ...hints] = name.split(",").map((part) => part.trim()).filter(Boolean);
  const reply = geocoding.parse(await getJson("Open-Meteo", withQuery("https://geocoding-api.open-meteo.com/v1/search", { name: city, count: 10, language: "en", format: "json" }), { signal }));
  const matches = (place: (typeof reply.results)[number]) => hints.filter((hint) => `${place.admin1} ${place.country}`.toLowerCase().includes(hint.toLowerCase())).length;
  const best = [...reply.results].sort((left, right) => matches(right) - matches(left))[0];
  if (!best) throw new AppError("not_found", `No place called "${name}" was found.`, 404);
  return { name: best.name, region: best.admin1, country: best.country, latitude: best.latitude, longitude: best.longitude, timezone: best.timezone };
}

export interface WeatherDay {
  date: string;
  description: string;
  max: number | null;
  min: number | null;
  rainMm: number | null;
  rainChance: number | null;
}

const numbers = z.array(z.number().nullable()).optional();
const daily = z.object({ daily: z.object({ time: z.array(z.string()), weather_code: numbers, temperature_2m_max: numbers, temperature_2m_min: numbers, precipitation_sum: numbers, precipitation_probability_max: numbers }) });

const FORECAST_DAYS = 15;
const DAILY = "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum";

/** A forecast for the next two weeks. For later dates, what the weather was like on the same dates a year before. */
export async function weather(place: Place, from: string, to: string, today: string, signal: AbortSignal): Promise<{ kind: "forecast" | "last_year"; days: WeatherDay[] }> {
  const forecast = to <= addDays(today, FORECAST_DAYS);
  const shared = { latitude: place.latitude, longitude: place.longitude, timezone: place.timezone };
  let start = from;
  let end = to;
  while (!forecast && end >= addDays(today, -7)) [start, end] = [yearBefore(start), yearBefore(end)];
  const url = forecast
    ? withQuery("https://api.open-meteo.com/v1/forecast", { ...shared, daily: `${DAILY},precipitation_probability_max`, start_date: from, end_date: to })
    : withQuery("https://archive-api.open-meteo.com/v1/archive", { ...shared, daily: DAILY, start_date: start, end_date: end });
  const reply = daily.parse(await getJson("Open-Meteo", url, { signal })).daily;
  const at = (list: Array<number | null> | undefined, index: number) => list?.[index] ?? null;
  return {
    kind: forecast ? "forecast" : "last_year",
    days: reply.time.map((date, index) => ({
      date, description: describeWeather(at(reply.weather_code, index)), max: at(reply.temperature_2m_max, index), min: at(reply.temperature_2m_min, index),
      rainMm: at(reply.precipitation_sum, index), rainChance: at(reply.precipitation_probability_max, index),
    })),
  };
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

const yearBefore = (date: string) => `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`.replace(/-02-29$/, "-02-28");

/** WMO weather codes in words. */
function describeWeather(code: number | null): string {
  if (code === null) return "unknown";
  if (code === 0) return "clear";
  if (code <= 2) return "partly cloudy";
  if (code === 3) return "overcast";
  if (code <= 48) return "fog";
  if (code <= 57) return "drizzle";
  if (code <= 67) return "rain";
  if (code <= 77) return "snow";
  if (code <= 82) return "rain showers";
  if (code <= 86) return "snow showers";
  return "thunderstorm";
}

/* --------------------------------------------------------------- money */

const rate = z.object({ date: z.string(), rate: z.number() });

export async function exchangeRate(from: string, to: string, signal: AbortSignal): Promise<{ date: string; rate: number }> {
  if (from === to) return { date: new Date().toISOString().slice(0, 10), rate: 1 };
  return rate.parse(await getJson("The exchange rate service", `https://api.frankfurter.dev/v2/rate/${encodeURIComponent(from)}/${encodeURIComponent(to)}`, { signal }));
}

/* ------------------------------------------------------------ holidays */

export interface Holiday {
  date: string;
  name: string;
  note: string;
}

const nager = z.array(z.object({ date: z.string(), name: z.string(), localName: z.string().default("") }));

export async function publicHolidays(country: string, year: number, signal: AbortSignal): Promise<{ holidays: Holiday[]; source: string; url?: string }> {
  if (country === "IN") {
    const holidays = (indiaHolidays as Array<[string, string, string]>).filter(([date]) => date.startsWith(`${year}-`)).map(([date, name, kind]) => ({ date, name, note: kind === "gazetted" ? "national (gazetted)" : "optional or regional" }));
    if (!holidays.length) throw new AppError("not_found", "Indian holidays are available for 2026 to 2030.", 404);
    return { holidays, source: "Expected dates calculated in advance. Festivals that follow the moon can move by a day." };
  }
  const url = `https://nagerholidays.com/api/v4/Holidays/${encodeURIComponent(country)}/${year}`;
  const reply = nager.parse(await getJson("The holiday service", url, { signal }));
  return { holidays: reply.map((item) => ({ date: item.date, name: item.name, note: item.localName !== item.name ? item.localName : "" })), source: "nagerholidays.com", url: "https://nagerholidays.com" };
}

/* -------------------------------------------------------------- papers */

export interface Paper {
  title: string;
  url: string;
  year: number | null;
  authors: string[];
  venue: string;
  citations: number;
  openAccess: string | null;
  abstract: string;
}

const works = z.object({
  results: z.array(z.object({
    display_name: z.string().nullish(),
    id: z.string(),
    doi: z.string().nullish(),
    publication_year: z.number().nullish(),
    cited_by_count: z.number().nullish(),
    authorships: z.array(z.object({ author: z.object({ display_name: z.string().nullish() }).nullish() })).nullish(),
    primary_location: z.object({ source: z.object({ display_name: z.string().nullish() }).nullish() }).nullish(),
    open_access: z.object({ oa_url: z.string().nullish() }).nullish(),
    abstract_inverted_index: z.record(z.string(), z.array(z.number())).nullish(),
  })),
});

export async function searchPapers(query: string, options: { limit: number; fromYear?: number }, signal: AbortSignal): Promise<Paper[]> {
  const url = withQuery("https://api.openalex.org/works", {
    search: query.slice(0, 300),
    per_page: options.limit,
    filter: options.fromYear ? `from_publication_date:${options.fromYear}-01-01` : undefined,
    select: "id,doi,display_name,publication_year,cited_by_count,authorships,primary_location,open_access,abstract_inverted_index",
  });
  const reply = works.parse(await getJson("OpenAlex", url, { signal }));
  return reply.results.map((work) => ({
    title: work.display_name ?? "Untitled",
    url: work.doi ?? work.id,
    year: work.publication_year ?? null,
    authors: (work.authorships ?? []).flatMap((entry) => entry.author?.display_name ?? []),
    venue: work.primary_location?.source?.display_name ?? "",
    citations: work.cited_by_count ?? 0,
    openAccess: work.open_access?.oa_url ?? null,
    abstract: abstractOf(work.abstract_inverted_index),
  }));
}

/** OpenAlex stores abstracts as "word → positions". This puts the words back in order. */
function abstractOf(index: Record<string, number[]> | null | undefined): string {
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index ?? {})) for (const position of positions) if (position < 2_000) words[position] = word;
  return words.join(" ").replace(/\s+/g, " ").trim();
}
