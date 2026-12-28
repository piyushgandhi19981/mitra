import "server-only";
import { z } from "zod";
import { getJson, withQuery } from "./http";

/** Wikipedia and Wikivoyage. Free to use; texts are licensed CC BY-SA 4.0 and need a link to the source. */

export type WikiLanguage = "en" | "hi";
type Site = "wikipedia" | "wikivoyage";

export interface Article {
  title: string;
  url: string;
  summary: string;
}

const pages = z.object({
  query: z.object({ pages: z.array(z.object({ title: z.string(), index: z.number().default(0), extract: z.string().default(""), missing: z.boolean().default(false) })) }).optional(),
});

const api = (site: Site, language: WikiLanguage) => `https://${language}.${site}.org/w/api.php`;
const pageUrl = (site: Site, language: WikiLanguage, title: string) => `https://${language}.${site}.org/wiki/${encodeURIComponent(title.replaceAll(" ", "_"))}`;
const shared = { action: "query", prop: "extracts", explaintext: 1, format: "json", formatversion: 2, redirects: 1 };

export async function searchWikipedia(query: string, language: WikiLanguage, limit: number, signal: AbortSignal): Promise<Article[]> {
  const url = withQuery(api("wikipedia", language), { ...shared, generator: "search", gsrsearch: query.slice(0, 280), gsrlimit: limit, exintro: 1, exlimit: limit, exchars: 900 });
  const reply = pages.parse(await getJson("Wikipedia", url, { signal }));
  return (reply.query?.pages ?? [])
    .filter((page) => !page.missing)
    .sort((left, right) => left.index - right.index)
    .map((page) => ({ title: page.title, url: pageUrl("wikipedia", language, page.title), summary: page.extract.trim() }));
}

export interface GuideSection {
  heading: string;
  text: string;
}

/** A Wikivoyage article split at its main headings. Null when there is no guide for the place. */
export async function travelGuide(place: string, signal: AbortSignal): Promise<{ title: string; url: string; sections: GuideSection[] } | null> {
  const read = async (query: Record<string, string | number>) => {
    const reply = pages.parse(await getJson("Wikivoyage", withQuery(api("wikivoyage", "en"), { ...shared, ...query, exlimit: 1 }), { signal }));
    return reply.query?.pages.find((page) => !page.missing && page.extract.trim());
  };
  const page = (await read({ titles: place })) ?? (await read({ generator: "search", gsrsearch: place, gsrlimit: 1 }));
  if (!page) return null;
  const [intro = "", ...rest] = page.extract.split(/^== ?(?!=)(.+?) ?==$/m);
  const sections: GuideSection[] = [{ heading: "Overview", text: intro.trim() }];
  for (let index = 0; index + 1 < rest.length; index += 2) sections.push({ heading: rest[index]!.trim(), text: rest[index + 1]!.trim() });
  return { title: page.title, url: pageUrl("wikivoyage", "en", page.title), sections: sections.filter((section) => section.text) };
}
