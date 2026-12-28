import "server-only";
import { z } from "zod";
import { addDays, exchangeRate, findPlace, publicHolidays, weather } from "../integrations/open-data";
import { travelGuide } from "../integrations/wikipedia";
import { truncate } from "../text/terms";
import { defineTool, type ToolContext, type ToolDefinition } from "./types";

/** Facts for trips and everyday questions, all from open data without an account. */

const day = z.iso.date();
const todayIn = (timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const getWeather = defineTool({
  name: "get_weather",
  title: "Weather",
  group: "travel",
  description: "Weather for a place: a forecast for the next 15 days, or what it was like last year for later dates.",
  input: z.object({
    place: z.string().trim().min(2).max(120).describe("City, best with region or country, e.g. 'Jaipur, India'"),
    start_date: day.optional().describe("YYYY-MM-DD, default today"),
    end_date: day.optional().describe("YYYY-MM-DD, at most 16 days after the start"),
  }),
  risk: "read",
  repeatable: true,
  async run(input, context) {
    const today = todayIn(context.timezone);
    const from = input.start_date && input.start_date > today ? input.start_date : today;
    const wanted = input.end_date && input.end_date >= from ? input.end_date : addDays(from, input.start_date ? 0 : 6);
    const to = wanted > addDays(from, 15) ? addDays(from, 15) : wanted;
    const place = await findPlace(input.place, context.signal);
    const result = await weather(place, from, to, today, context.signal);
    const id = context.addSource({ title: "Weather data by Open-Meteo.com", kind: "web", url: "https://open-meteo.com/" });
    const lines = result.days.map((entry) => {
      const rain = entry.rainMm ? `, ${entry.rainMm} mm rain` : "";
      const chance = entry.rainChance === null ? "" : `, ${entry.rainChance}% chance of rain`;
      return `${entry.date}: ${entry.description}, ${entry.min ?? "?"} to ${entry.max ?? "?"} °C${rain}${chance}`;
    });
    const label = [place.name, place.region, place.country].filter(Boolean).join(", ");
    const intro = result.kind === "forecast" ? `Forecast for ${label} [${id}]` : `A forecast is not possible that far ahead. This was the weather in ${label} on the same dates a year earlier [${id}]`;
    return { text: [intro, ...lines].join("\n"), summary: `${label}, ${result.days.length} day${result.days.length === 1 ? "" : "s"}` };
  },
});

const guide = defineTool({
  name: "travel_guide",
  title: "Wikivoyage travel guide",
  group: "travel",
  description: "Read the free Wikivoyage guide of a city, region or country. Without 'sections' you get the overview and the list of sections.",
  input: z.object({
    place: z.string().trim().min(2).max(120),
    sections: z.array(z.string().max(60)).max(5).default([]).describe("e.g. ['See', 'Eat', 'Get around', 'Stay safe']"),
  }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  async run(input, context) {
    const article = await travelGuide(input.place, context.signal);
    if (!article) return { text: `There is no travel guide for "${input.place}". Try the nearest larger city.`, summary: "No guide found" };
    const id = context.addSource({ title: `${article.title} – Wikivoyage`, kind: "web", url: article.url });
    const wanted = input.sections.map((name) => name.toLowerCase());
    const chosen = wanted.length ? article.sections.filter((section) => wanted.some((name) => section.heading.toLowerCase().includes(name))) : article.sections.slice(0, 1);
    const limit = Math.floor(12_000 / Math.max(chosen.length, 1));
    const body = chosen.map((section) => `## ${section.heading}\n${truncate(section.text, limit)}`).join("\n\n") || "None of these sections exist.";
    return { text: `[${id}] ${article.title}\n${article.url}\nSections: ${article.sections.map((section) => section.heading).join(", ")}\n\n${body}`, summary: article.title, urls: [article.url] };
  },
});

const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter code such as INR");

const convertCurrency = defineTool({
  name: "convert_currency",
  title: "Exchange rate",
  group: "travel",
  description: "Convert an amount between currencies with the latest official daily rate.",
  input: z.object({ amount: z.number().positive().default(1), from: currency, to: currency }),
  risk: "read",
  repeatable: true,
  async run(input, context: ToolContext) {
    const { rate, date } = await exchangeRate(input.from, input.to, context.signal);
    const id = context.addSource({ title: `Exchange rate ${input.from}–${input.to} (${date})`, kind: "web", url: "https://frankfurter.dev/" });
    const result = (input.amount * rate).toFixed(2);
    return { text: `${input.amount} ${input.from} = ${result} ${input.to}. Rate of ${date}: 1 ${input.from} = ${rate} ${input.to} [${id}]. Banks and cards add their own fees.`, summary: `${input.amount} ${input.from} = ${result} ${input.to}` };
  },
});

const holidays = defineTool({
  name: "public_holidays",
  title: "Public holidays",
  group: "travel",
  description: "Public holidays and festivals of a country in a year. Useful for planning trips, leave and deadlines.",
  input: z.object({ country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use a two-letter code such as IN").default("IN"), year: z.int().min(2020).max(2035) }),
  risk: "read",
  repeatable: true,
  async run(input, context) {
    const result = await publicHolidays(input.country, input.year, context.signal);
    const cited = result.url ? ` [${context.addSource({ title: "Public holidays", kind: "web", url: result.url })}]` : "";
    const lines = result.holidays.map((item) => `${item.date}: ${item.name}${item.note ? ` (${item.note})` : ""}`);
    return { text: `${result.source}${cited}\n${lines.join("\n")}`, summary: `${result.holidays.length} dates in ${input.year}` };
  },
});

export const travelTools: ToolDefinition[] = [getWeather, guide, convertCurrency, holidays];
