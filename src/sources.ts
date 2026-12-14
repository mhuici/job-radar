import type { Job } from "./types.ts";

export type SourceConfig =
  | { ats: "greenhouse" | "ashby" | "lever" | "workable"; token: string }
  | { ats: "remoteok"; tag: string }
  | { ats: "getonbrd" | "himalayas" | "remotive"; query: string };

// Workable, Get on Board, Himalayas and Remotive endpoints and field names follow
// Fabrizio9898/job-radar (MIT, https://github.com/Fabrizio9898/job-radar).
const COUNTRY = "Argentina";

const MAX_TEXT = 6000; // enough for the model to judge location and hiring rules

const decode = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

// Greenhouse sends escaped HTML whose text is escaped again, so decode on both sides of the tag strip.
export function htmlToText(html: string): string {
  return decode(decode(html)
    .replace(/<(br|\/p|\/li|\/h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, MAX_TEXT);
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { "User-Agent": "job-radar (+https://github.com/mhuici/job-radar)" } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

// Monthly USD from an annual or hourly range; null for other currencies or units.
function monthly(min: number | undefined, max: number | undefined, interval: string, currency = "USD") {
  if (!min && !max) return null;
  if (currency.toUpperCase() !== "USD") return null;
  const factor = /hour/i.test(interval) ? 173 : /month/i.test(interval) ? 1 : /year|annual/i.test(interval) ? 1 / 12 : null;
  if (factor === null) return null;
  const lo = Math.round((min ?? max!) * factor);
  const hi = Math.round((max ?? min!) * factor);
  return { min: lo, max: hi };
}

export function fromGreenhouse(token: string, data: any): Job[] {
  return (data.jobs ?? []).map((j: any) => ({
    id: `greenhouse:${token}:${j.id}`,
    source: `greenhouse:${token}`,
    company: j.company_name ?? token,
    title: j.title,
    url: j.absolute_url,
    location: j.location?.name ?? "",
    text: htmlToText(j.content ?? ""),
    postedAt: j.first_published ?? j.updated_at ?? null,
    salaryMonthlyUsd: null,
  }));
}

export function fromAshby(org: string, data: any): Job[] {
  return (data.jobs ?? []).filter((j: any) => j.isListed !== false).map((j: any) => {
    const comp = j.compensation?.summaryComponents?.find((c: any) => c.compensationType === "Salary");
    return {
      id: `ashby:${org}:${j.id}`,
      source: `ashby:${org}`,
      company: org,
      title: j.title,
      url: j.jobUrl ?? j.applyUrl,
      location: [j.location, j.workplaceType, ...(j.secondaryLocations ?? []).map((l: any) => l.location)].filter(Boolean).join(" | "),
      text: (j.descriptionPlain ?? htmlToText(j.descriptionHtml ?? "")).slice(0, MAX_TEXT),
      postedAt: j.publishedAt ?? null,
      salaryMonthlyUsd: comp ? monthly(comp.minValue, comp.maxValue, comp.interval ?? "", comp.currencyCode) : null,
    };
  });
}

export function fromLever(company: string, data: any[]): Job[] {
  return (data ?? []).map((j: any) => ({
    id: `lever:${company}:${j.id}`,
    source: `lever:${company}`,
    company,
    title: j.text,
    url: j.hostedUrl,
    location: [j.categories?.location, ...(j.categories?.allLocations ?? []), j.workplaceType].filter(Boolean).join(" | "),
    text: [j.descriptionPlain, ...(j.lists ?? []).map((l: any) => `${l.text}\n${htmlToText(l.content ?? "")}`), j.additionalPlain]
      .filter(Boolean).join("\n").slice(0, MAX_TEXT),
    postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : null,
    salaryMonthlyUsd: j.salaryRange ? monthly(j.salaryRange.min, j.salaryRange.max, j.salaryRange.interval ?? "", j.salaryRange.currency) : null,
  }));
}

export function fromRemoteOk(data: any[]): Job[] {
  return (data ?? []).filter((j: any) => j.id && j.position).map((j: any) => ({
    id: `remoteok:${j.id}`,
    source: "remoteok",
    company: j.company,
    title: j.position,
    url: j.url,
    location: j.location ?? "",
    text: htmlToText(j.description ?? ""),
    postedAt: j.date ?? null,
    salaryMonthlyUsd: j.salary_max ? monthly(j.salary_min, j.salary_max, "year") : null,
  }));
}

export function fromWorkable(account: string, data: any): Job[] {
  return (data?.jobs ?? []).map((j: any) => {
    const places = [j.city, j.country, ...(j.locations ?? []).flatMap((l: any) => [l.city, l.country]), j.telecommuting ? "Remote" : null];
    return {
      id: `workable:${account}:${j.shortcode ?? j.id}`,
      source: `workable:${account}`,
      company: data.name ?? account,
      title: j.title,
      url: j.url ?? j.shortlink,
      location: [...new Set(places.filter(Boolean))].join(" | "),
      text: htmlToText(j.description ?? ""),
      postedAt: j.published_on ?? j.created_at ?? null,
      salaryMonthlyUsd: null,
    };
  });
}

const fromEpoch = (s: number | undefined) => (s ? new Date(s * 1000).toISOString() : null);

// Get on Board covers LATAM; keep fully remote roles and roles in COUNTRY.
export function fromGetOnBoard(data: any): Job[] {
  return (data?.data ?? []).flatMap((j: any) => {
    const a = j.attributes ?? {};
    const countries: string[] = a.countries ?? [];
    const inCountry = countries.some((c) => c.toLowerCase() === COUNTRY.toLowerCase());
    if (!inCountry && a.remote_modality !== "fully_remote") return [];
    return [{
      id: `getonbrd:${j.id}`,
      source: "getonbrd",
      company: a.company?.data?.attributes?.name ?? "",
      title: a.title,
      url: j.links?.public_url ?? "",
      location: [inCountry ? COUNTRY : "Latin America", a.remote_modality === "fully_remote" ? "Remote" : ""].filter(Boolean).join(" | "),
      text: htmlToText(`${a.description ?? ""} ${a.functions ?? ""}`),
      postedAt: fromEpoch(a.published_at),
      salaryMonthlyUsd: null,
    }];
  });
}

// A place counts when it is the country itself or a region that contains it (e.g. "LATAM", "Latin America").
const REGIONS = ["latam", "latin america", "latinoamerica", "latinoamérica", "south america", "americas", "worldwide", "anywhere"];
const openToCountry = (place: string) => {
  const p = place.toLowerCase().trim();
  return p === COUNTRY.toLowerCase() || REGIONS.some((r) => p === r || p.includes(r));
};

// Himalayas ranks by the country parameter but still returns roles restricted elsewhere
// (e.g. "United States" or "Netherlands" only), so keep only worldwide roles and those that list the country or a region that contains it.
export function fromHimalayas(data: any): Job[] {
  return (data?.jobs ?? []).flatMap((j: any) => {
    const places: string[] = (j.locationRestrictions ?? [])
      .map((r: any) => (typeof r === "string" ? r : r?.name ?? r?.country ?? ""))
      .filter(Boolean);
    if (places.length && !places.some(openToCountry)) return [];
    return [{
      id: `himalayas:${j.guid ?? j.applicationLink}`,
      source: "himalayas",
      company: j.companyName ?? "",
      title: j.title,
      url: j.applicationLink ?? j.guid ?? "",
      location: places.length ? places.join(" | ") : "Worldwide",
      text: htmlToText(j.description ?? ""),
      postedAt: fromEpoch(j.pubDate),
      salaryMonthlyUsd: null,
    }];
  });
}

export function fromRemotive(data: any): Job[] {
  return (data?.jobs ?? []).map((j: any) => ({
    id: `remotive:${j.id}`,
    source: "remotive",
    company: (j.company_name ?? "").trim(),
    title: j.title,
    url: j.url,
    location: j.candidate_required_location ?? "",
    text: htmlToText(j.description ?? ""),
    postedAt: j.publication_date ?? null,
    salaryMonthlyUsd: null,
  }));
}

export async function fetchSource(s: SourceConfig): Promise<Job[]> {
  switch (s.ats) {
    case "greenhouse":
      return fromGreenhouse(s.token, await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(s.token)}/jobs?content=true`));
    case "ashby":
      return fromAshby(s.token, await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(s.token)}?includeCompensation=true`));
    case "lever":
      return fromLever(s.token, await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(s.token)}?mode=json`));
    case "remoteok":
      return fromRemoteOk(await getJson(`https://remoteok.com/api?tag=${encodeURIComponent(s.tag)}`));
    case "workable":
      return fromWorkable(s.token, await getJson(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(s.token)}?details=true`));
    case "getonbrd":
      return fromGetOnBoard(await getJson(`https://www.getonbrd.com/api/v0/search/jobs?query=${encodeURIComponent(s.query)}&per_page=50&expand=${encodeURIComponent('["company"]')}`));
    case "himalayas":
      return fromHimalayas(await getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(s.query)}&country=${encodeURIComponent(COUNTRY)}`));
    case "remotive":
      return fromRemotive(await getJson(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(s.query)}`));
  }
}

// One failing board must not sink the run; failures are reported in the run log.
export async function fetchAll(sources: SourceConfig[]) {
  const results = await Promise.allSettled(sources.map(fetchSource));
  const jobs = new Map<string, Job>();
  const errors: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") r.value.forEach((j) => jobs.set(j.id, j));
    else errors.push(`${JSON.stringify(sources[i])}: ${r.reason?.message ?? r.reason}`);
  });
  return { jobs: [...jobs.values()], errors };
}
