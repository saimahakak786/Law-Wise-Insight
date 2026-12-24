import { Router, Request, Response } from "express";

import {
  getKanoonCoverage,
  searchKanoonJudgments,
  listKanoonJudgments,
  getKanoonJudgment,
  getKanoonJudgmentText,
  getKanoonActs,
  searchKanoonStatutes,
  getKanoonAct,
  getKanoonActSections,
  getKanoonActSection,
  normalizeKanoonJudgments,
  normalizeKanoonJudgment,
  normalizeKanoonAct,
  normalizeKanoonSection,
  getKanoonConnectorStatus,
} from "../../services/jurisdictions/kanoonIndiaConnector";

const router: Router = Router();

/* ==========================================================================
   LAWISE GLOBAL CASE-LAW ENGINE

   INDIA - Kanoon API + official court source directory
   USA   - CourtListener API
   UK    - National Archives Find Case Law API
   UAE   - Official court source directory

   IMPORTANT:
   - Never invent case names, citations, or judgments.
   - Kanoon coverage is partial.
   - Kanoon results remain UNVERIFIED until independently checked.
   - UK bulk computational/AI analysis remains disabled pending permission.
   ========================================================================== */

/* --------------------------------------------------------------------------
   API CONFIGURATION
-------------------------------------------------------------------------- */

const COURTLISTENER_API =
  "https://www.courtlistener.com/api/rest/v4";

const COURTLISTENER_WEBSITE =
  "https://www.courtlistener.com";

const UK_CASELAW_API =
  "https://caselaw.nationalarchives.gov.uk";

const UK_CASELAW_DOCUMENTATION =
  "https://nationalarchives.github.io/ds-caselaw-docs/";

const UK_COMPUTATIONAL_ANALYSIS_ENABLED = false;

const REQUEST_TIMEOUT_MS = 20000;

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 20;

/* --------------------------------------------------------------------------
   TYPES
-------------------------------------------------------------------------- */

interface CourtSource {
  name: string;
  country: string;
  description: string;
  url: string;
  type: "official" | "public_database";
  automatedSearch: boolean;
  judgmentRetrieval: boolean;
  notes?: string;
}

interface JurisdictionSource {
  code: string;
  name: string;
  country: string;
  caseSearch: boolean;
  judgmentRetrieval: boolean;
  computationalAnalysis: boolean;
  sources: CourtSource[];
}

interface CaseSearchResult {
  id: string;
  caseName: string;
  court: string;
  date: string | null;
  citation: string | null;
  docketNumber: string | null;
  source: string;
  sourceUrl: string;
  judgmentUrl: string | null;
  jurisdiction: string;
}

interface CourtListenerOpinion {
  id?: number;
  cluster_id?: number;
  caseName?: string;
  case_name?: string;
  court?: string;
  dateFiled?: string;
  date_filed?: string;
  citation?: string[];
  docketNumber?: string;
  docket_number?: string;
  absolute_url?: string;
  snippet?: string;
  plain_text?: string;
  html?: string;
  html_with_citations?: string;
  html_lawbox?: string;
  xml_harvard?: string;
  [key: string]: unknown;
}

interface CourtListenerSearchResponse {
  count?: number;
  next?: string | null;
  previous?: string | null;
  results?: CourtListenerOpinion[];
}

interface NormalizedCourtListenerOpinion {
  opinionId: string;
  judgmentText: string;
  sourceUrl: string | null;
}

/* UK search result now preserves the exact XML judgment URL. */

interface UKSearchResult {
  id: string;
  title: string;
  date: string | null;
  uri: string;
  sourceUrl: string;
  xmlUrl: string | null;
  jurisdiction: string;
}

interface UKJudgmentDocument {
  title: string;
  uri: string;
  contentType: string;
  xml: string;
  source: string;
  jurisdiction: string;
}

/* --------------------------------------------------------------------------
   OFFICIAL SOURCE DIRECTORIES
-------------------------------------------------------------------------- */

const INDIA_SOURCES: CourtSource[] = [
  {
    name: "Supreme Court of India - e-SCR",
    country: "India",
    description:
      "Official Supreme Court judgments and case-law search portal.",
    url: "https://scr.sci.gov.in/scrsearch/",
    type: "official",
    automatedSearch: false,
    judgmentRetrieval: false,
    notes:
      "Use the official portal. Automated extraction is not enabled."
  },
  {
    name: "eCourts High Court Services",
    country: "India",
    description:
      "Official High Court case information and services.",
    url: "https://hcservices.ecourts.gov.in/hcservices/main.php",
    type: "official",
    automatedSearch: false,
    judgmentRetrieval: false,
    notes:
      "Official portal access only. No automated scraping is enabled."
  },
  {
    name: "eCourts Judgments Portal",
    country: "India",
    description:
      "Official judgments portal of the Indian eCourts system.",
    url: "https://judgments.ecourts.gov.in/",
    type: "official",
    automatedSearch: false,
    judgmentRetrieval: false,
    notes:
      "Use the official portal for judgment searches."
  },
  {
    name: "Kanoon API",
    country: "India",
    description:
      "Legal research API providing searchable judgments, judgment retrieval, Acts and statutory sections.",
    url: "https://api.kanoon.dev",
    type: "public_database",
    automatedSearch: true,
    judgmentRetrieval: true,
    notes:
      "Coverage is partial. Check live API coverage. Retrieved material remains UNVERIFIED until independently checked against an authoritative source."
  }
];

const USA_SOURCES: CourtSource[] = [
  {
    name: "CourtListener",
    country: "United States",
    description:
      "Public legal research database providing case-law search and judgment information through its API.",
    url: COURTLISTENER_WEBSITE,
    type: "public_database",
    automatedSearch: true,
    judgmentRetrieval: true,
    notes:
      "API access requires a valid COURTLISTENER_API_TOKEN."
  }
];

const UK_SOURCES: CourtSource[] = [
  {
    name: "The National Archives - Find Case Law",
    country: "United Kingdom",
    description:
      "Official service providing published judgments and case-law documents.",
    url: UK_CASELAW_API,
    type: "official",
    automatedSearch: true,
    judgmentRetrieval: true,
    notes:
      "Individual search and retrieval are supported. Bulk computational analysis and AI processing remain disabled pending written licence approval."
  },
  {
    name: "National Archives API Documentation",
    country: "United Kingdom",
    description:
      "Technical documentation for the Find Case Law service.",
    url: UK_CASELAW_DOCUMENTATION,
    type: "official",
    automatedSearch: false,
    judgmentRetrieval: false
  }
];

const UAE_SOURCES: CourtSource[] = [
  {
    name: "UAE Ministry of Justice - Court Judgments",
    country: "United Arab Emirates",
    description:
      "Official Ministry of Justice court judgments information.",
    url:
      "https://www.moj.gov.ae/en/laws-and-legislation/court-judgments.aspx",
    type: "official",
    automatedSearch: false,
    judgmentRetrieval: false,
    notes:
      "Official portal access only. No automated scraping or republication is enabled."
  },
  {
    name: "Abu Dhabi Judicial Department",
    country: "United Arab Emirates",
    description:
      "Official Abu Dhabi Judicial Department portal.",
    url: "https://www.adjd.gov.ae/",
    type: "official",
    automatedSearch: false,
    judgmentRetrieval: false,
    notes:
      "Check applicable permissions before extracting or republishing judgment content."
  }
];

const JURISDICTION_DIRECTORY: JurisdictionSource[] = [
  {
    code: "INDIA",
    name: "India",
    country: "India",
    caseSearch: true,
    judgmentRetrieval: true,
    computationalAnalysis: false,
    sources: INDIA_SOURCES
  },
  {
    code: "USA",
    name: "United States",
    country: "United States",
    caseSearch: true,
    judgmentRetrieval: true,
    computationalAnalysis: true,
    sources: USA_SOURCES
  },
  {
    code: "UK",
    name: "United Kingdom",
    country: "United Kingdom",
    caseSearch: true,
    judgmentRetrieval: true,
    computationalAnalysis:
      UK_COMPUTATIONAL_ANALYSIS_ENABLED,
    sources: UK_SOURCES
  },
  {
    code: "UAE",
    name: "United Arab Emirates",
    country: "United Arab Emirates",
    caseSearch: false,
    judgmentRetrieval: false,
    computationalAnalysis: false,
    sources: UAE_SOURCES
  }
];

/* --------------------------------------------------------------------------
   GENERAL HELPERS
-------------------------------------------------------------------------- */

function getErrorStatus(error: unknown): number {
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error
  ) {
    const status = Number(
      (error as { status?: unknown }).status
    );

    if (
      Number.isInteger(status) &&
      status >= 400 &&
      status <= 599
    ) {
      return status;
    }
  }

  return 500;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "An unexpected error occurred.";
}

async function fetchJson<T>(
  url: string,
  headers: Record<string, string> = {}
): Promise<T> {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
      signal: controller.signal
    });

    if (!response.ok) {
      const error = new Error(
        `External service returned HTTP ${response.status}.`
      );

      (error as Error & { status?: number }).status =
        response.status;

      throw error;
    }

    return (await response.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchText(
  url: string,
  headers: Record<string, string> = {}
): Promise<string> {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
      signal: controller.signal
    });

    if (!response.ok) {
      const error = new Error(
        `External service returned HTTP ${response.status}.`
      );

      (error as Error & { status?: number }).status =
        response.status;

      throw error;
    }

    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

function validatePagination(
  pageValue: unknown,
  pageSizeValue: unknown
): {
  page: number;
  pageSize: number;
} {
  const page = Math.max(
    1,
    Number.parseInt(String(pageValue ?? "1"), 10) || 1
  );

  const requestedSize =
    Number.parseInt(
      String(pageSizeValue ?? DEFAULT_PAGE_SIZE),
      10
    ) || DEFAULT_PAGE_SIZE;

  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, requestedSize)
  );

  return {
    page,
    pageSize
  };
}

function cleanString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim();
}

function normalizeOpinionHtml(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/* --------------------------------------------------------------------------
   XML HELPERS - UK NATIONAL ARCHIVES
-------------------------------------------------------------------------- */

function decodeXml(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_match, code) =>
      String.fromCharCode(Number(code))
    )
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) =>
      String.fromCharCode(parseInt(code, 16))
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function escapeRegExp(value: string): string {
  return value.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );
}

function getXmlTag(
  xml: string,
  tagName: string
): string | null {
  const escaped = escapeRegExp(tagName);

  const expression = new RegExp(
    `<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`,
    "i"
  );

  const match = xml.match(expression);

  if (!match) {
    return null;
  }

  return decodeXml(
    match[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function getXmlAttribute(
  xml: string,
  attribute: string
): string | null {
  const escaped = escapeRegExp(attribute);

  const expression = new RegExp(
    `${escaped}=["']([^"']+)["']`,
    "i"
  );

  const match = xml.match(expression);

  return match ? decodeXml(match[1]) : null;
}

function extractXmlEntries(xml: string): string[] {
  return (
    xml.match(
      /<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi
    ) || []
  );
}

/* Updated: can extract the exact AKN XML link from an Atom entry. */

function extractAtomLink(
  entry: string,
  preferredType?: string
): string | null {
  const links = entry.match(/<link\b[^>]*>/gi) || [];

  for (const link of links) {
    const href = getXmlAttribute(link, "href");
    const type = getXmlAttribute(link, "type");
    const rel = getXmlAttribute(link, "rel");

    if (!href) continue;

    if (rel && rel !== "alternate") continue;

    if (preferredType) {
      if (type === preferredType) {
        return href;
      }
    } else if (!type || type === "text/html") {
      return href;
    }
  }

  return null;
}

function extractTnaUri(entry: string): string | null {
  return (
    getXmlTag(entry, "tna:uri") ||
    getXmlTag(entry, "uri")
  );
}
/* -------------------------------------------------------------------------- */
/* INDIA — KANOON CONNECTOR                                                   */
/* -------------------------------------------------------------------------- */

router.get("/india/coverage", async (_req: Request, res: Response) => {
  try {
    const coverage = await getKanoonCoverage();
    return res.json({
      success: true,
      jurisdiction: "INDIA",
      coverage,
      connector: getKanoonConnectorStatus(),
    });
  } catch (error) {
    return res.status(getErrorStatus(error)).json({
      success: false,
      error: getErrorMessage(error),
    });
  }
});

router.get("/india/search", async (req: Request, res: Response) => {
  try {
    const q = cleanString(req.query.q);
    if (!q) {
      return res.status(400).json({
        success: false,
        error: "Search query is required.",
      });
    }

    const limit = validatePagination(req.query.limit, DEFAULT_PAGE_SIZE);
    const page = cleanString(req.query.page) || undefined;

    const results = await searchKanoonJudgments({
      q,
      court: cleanString(req.query.court) || undefined,
      case_type: cleanString(req.query.case_type) || undefined,
      cnr: cleanString(req.query.cnr) || undefined,
      from: cleanString(req.query.from) || undefined,
      to: cleanString(req.query.to) || undefined,
      limit,
      page,
    });

    const normalized = normalizeKanoonJudgments(results);

    return res.json({
      success: true,
      jurisdiction: "INDIA",
      query: q,
      count: normalized.length,
      results: normalized,
      notice:
        "Search results are retrieved from the connected legal source. Verify the original judgment before relying on it.",
    });
  } catch (error) {
    return res.status(getErrorStatus(error)).json({
      success: false,
      error: getErrorMessage(error),
    });
  }
});

router.get("/india/judgments", async (req: Request, res: Response) => {
  try {
    const limit = validatePagination(req.query.limit, DEFAULT_PAGE_SIZE);

    const results = await listKanoonJudgments({
      court: cleanString(req.query.court) || undefined,
      case_type: cleanString(req.query.case_type) || undefined,
      cnr: cleanString(req.query.cnr) || undefined,
      from: cleanString(req.query.from) || undefined,
      to: cleanString(req.query.to) || undefined,
      limit,
      starting_after: cleanString(req.query.starting_after) || undefined,
    });

    return res.json({
      success: true,
      jurisdiction: "INDIA",
      results: normalizeKanoonJudgments(results),
    });
  } catch (error) {
    return res.status(getErrorStatus(error)).json({
      success: false,
      error: getErrorMessage(error),
    });
  }
});

router.get("/india/judgment/:id", async (req: Request, res: Response) => {
  try {
    const judgment = await getKanoonJudgment(req.params.id);

    return res.json({
      success: true,
      jurisdiction: "INDIA",
      judgment: normalizeKanoonJudgment(judgment),
    });
  } catch (error) {
    return res.status(getErrorStatus(error)).json({
      success: false,
      error: getErrorMessage(error),
    });
  }
});

router.get(
  "/india/judgment/:id/text",
  async (req: Request, res: Response) => {
    try {
      const judgment = await getKanoonJudgmentText(req.params.id);

      return res.json({
        success: true,
        jurisdiction: "INDIA",
        judgment,
      });
    } catch (error) {
      return res.status(getErrorStatus(error)).json({
        success: false,
        error: getErrorMessage(error),
      });
    }
  }
);

/* -------------------------------------------------------------------------- */
/* INDIA — LEGISLATION                                                        */
/* -------------------------------------------------------------------------- */

router.get("/india/acts", async (req: Request, res: Response) => {
  try {
    const results = await getKanoonActs({
      limit: validatePagination(req.query.limit, DEFAULT_PAGE_SIZE),
      page: cleanString(req.query.page) || undefined,
    });

    return res.json({
      success: true,
      jurisdiction: "INDIA",
      results: Array.isArray(results)
        ? results.map((item: any) => normalizeKanoonAct(item))
        : results,
    });
  } catch (error) {
    return res.status(getErrorStatus(error)).json({
      success: false,
      error: getErrorMessage(error),
    });
  }
});

router.get("/india/acts/search", async (req: Request, res: Response) => {
  try {
    const q = cleanString(req.query.q);

    if (!q) {
      return res.status(400).json({
        success: false,
        error: "Act search query is required.",
      });
    }

    const status = cleanString(req.query.status);

    if (
      status &&
      !["in_force", "omitted", "repealed"].includes(status)
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid act status.",
      });
    }

    const results = await searchKanoonStatutes({
      q,
      status: status || undefined,
      limit: validatePagination(req.query.limit, DEFAULT_PAGE_SIZE),
      page: cleanString(req.query.page) || undefined,
    });

    return res.json({
      success: true,
      jurisdiction: "INDIA",
      query: q,
      results: Array.isArray(results)
        ? results.map((item: any) => normalizeKanoonAct(item))
        : results,
    });
  } catch (error) {
    return res.status(getErrorStatus(error)).json({
      success: false,
      error: getErrorMessage(error),
    });
  }
});

router.get("/india/acts/:act", async (req: Request, res: Response) => {
  try {
    const act = await getKanoonAct(req.params.act);

    return res.json({
      success: true,
      jurisdiction: "INDIA",
      act: normalizeKanoonAct(act),
    });
  } catch (error) {
    return res.status(getErrorStatus(error)).json({
      success: false,
      error: getErrorMessage(error),
    });
  }
});

router.get(
  "/india/acts/:act/sections",
  async (req: Request, res: Response) => {
    try {
      const sections = await getKanoonActSections(req.params.act);

      return res.json({
        success: true,
        jurisdiction: "INDIA",
        sections: Array.isArray(sections)
          ? sections.map((item: any) => normalizeKanoonSection(item))
          : sections,
      });
    } catch (error) {
      return res.status(getErrorStatus(error)).json({
        success: false,
        error: getErrorMessage(error),
      });
    }
  }
);

router.get(
  "/india/acts/:act/sections/:number",
  async (req: Request, res: Response) => {
    try {
      const section = await getKanoonActSection(
        req.params.act,
        req.params.number
      );

      return res.json({
        success: true,
        jurisdiction: "INDIA",
        section: normalizeKanoonSection(section),
      });
    } catch (error) {
      return res.status(getErrorStatus(error)).json({
        success: false,
        error: getErrorMessage(error),
      });
    }
  }
);

/* -------------------------------------------------------------------------- */
/* USA — COURTLISTENER SEARCH                                                 */
/* -------------------------------------------------------------------------- */

async function searchCourtListener(
  query: string,
  pageSize: number,
  page: number
): Promise<CaseSearchResult[]> {
  const token = process.env.COURTLISTENER_API_TOKEN;

  if (!token) {
    throw new Error("CourtListener API token is not configured.");
  }

  const params = new URLSearchParams({
    q: query,
    type: "o",
    order_by: "dateFiled desc",
    page: String(page),
    page_size: String(pageSize),
  });

  const data = await fetchJson<CourtListenerSearchResponse>(
    `${COURTLISTENER_API}/search/?${params.toString()}`,
    {
      headers: {
        Authorization: `Token ${token}`,
        Accept: "application/json",
      },
    }
  );

  return (data.results || []).map((item: any) => {
    const clusterId =
      item.cluster_id ??
      item.cluster?.id ??
      item.id;

    const id = String(clusterId ?? item.id ?? "");

    return {
      id,
      jurisdiction: "USA",
      caseName:
        item.caseName ||
        item.case_name ||
        item.opinions?.[0]?.case_name ||
        "Untitled case",
      court:
        item.court ||
        item.court_id ||
        "United States Court",
      date:
        item.dateFiled ||
        item.date_filed ||
        item.date_created ||
        null,
      citation:
        item.citation ||
        item.citations?.[0] ||
        null,
      docket:
        item.docketNumber ||
        item.docket_number ||
        null,
      source: "CourtListener",
      sourceUrl: `${COURTLISTENER_WEBSITE}/`,
      judgmentUrl: `/usa/judgment/${encodeURIComponent(id)}`,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* USA — COURTLISTENER JUDGMENT RETRIEVAL                                      */
/* -------------------------------------------------------------------------- */

async function fetchCourtListenerJudgment(clusterId: string) {
  const token = process.env.COURTLISTENER_API_TOKEN;

  if (!token) {
    throw new Error("CourtListener API token is not configured.");
  }

  if (!/^\d+$/.test(clusterId)) {
    throw new Error("Invalid CourtListener cluster ID.");
  }

  const headers = {
    Authorization: `Token ${token}`,
    Accept: "application/json",
  };

  const cluster = await fetchJson<any>(
    `${COURTLISTENER_API}/clusters/${encodeURIComponent(clusterId)}/`,
    { headers }
  );

  const opinionReferences: any[] = Array.isArray(cluster.sub_opinions)
    ? cluster.sub_opinions
    : [];

  const opinions: any[] = [];

  for (const reference of opinionReferences) {
    let opinion: any = reference;

    if (typeof reference === "string") {
      const referenceUrl = new URL(reference, COURTLISTENER_API);

      if (
        referenceUrl.protocol !== "https:" ||
        referenceUrl.hostname !== "www.courtlistener.com"
      ) {
        continue;
      }

      opinion = await fetchJson<any>(referenceUrl.toString(), { headers });
    } else if (reference && typeof reference === "object") {
      const apiUrl =
        reference.resource_uri ||
        reference.absolute_url ||
        reference.url;

      if (
        typeof apiUrl === "string" &&
        apiUrl.startsWith("http")
      ) {
        const referenceUrl = new URL(apiUrl);

        if (
          referenceUrl.protocol !== "https:" ||
          referenceUrl.hostname !== "www.courtlistener.com"
        ) {
          continue;
        }

        opinion = await fetchJson<any>(referenceUrl.toString(), {
          headers,
        });
      }
    }

    const opinionText =
      opinion.plain_text ||
      normalizeOpinionHtml(opinion.html_with_citations || opinion.html || "");

    opinions.push({
      id: opinion.id ?? null,
      type: opinion.type ?? null,
      author: opinion.author ?? null,
      dateCreated: opinion.date_created ?? null,
      text: opinionText,
      sourceUrl:
        typeof opinion.absolute_url === "string"
          ? `${COURTLISTENER_WEBSITE}${opinion.absolute_url}`
          : null,
    });
  }

  return {
    success: true,
    jurisdiction: "USA",
    source: "CourtListener",
    cluster: {
      id: cluster.id,
      caseName:
        cluster.case_name ||
        cluster.caseName ||
        "Untitled case",
      dateFiled:
        cluster.date_filed ||
        cluster.dateFiled ||
        null,
      docketNumber:
        cluster.docket_number ||
        cluster.docketNumber ||
        null,
      citations: cluster.citations || [],
      court: cluster.court || null,
    },
    opinions,
    sourceUrl: `${COURTLISTENER_WEBSITE}/`,
  };
}
/* -------------------------------------------------------------------------- */
/* UK — NATIONAL ARCHIVES FIND CASE LAW                                       */
/* -------------------------------------------------------------------------- */

function extractAtomEntries(xml: string): string[] {
  return extractXmlEntries(xml);
}

function getSafeUKUrl(value: string | null | undefined): string | null {
  if (!value) return null;

  try {
    const parsed = new URL(value, UK_CASELAW_API);

    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== "caselaw.nationalarchives.gov.uk"
    ) {
      return null;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

function getSafeUKXmlUrl(
  value: string | null | undefined
): string | null {
  const safeUrl = getSafeUKUrl(value);

  if (!safeUrl) return null;

  try {
    const parsed = new URL(safeUrl);

    if (!parsed.pathname.endsWith("/data.xml")) {
      return null;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

async function searchUKCaseLaw(
  query: string,
  page: number,
  pageSize: number
): Promise<UKSearchResult[]> {
  const params = new URLSearchParams({
    query,
    page: String(page),
  });

  const feedUrl =
    `${UK_CASELAW_API}/atom.xml?${params.toString()}`;

  const xml = await fetchText(feedUrl, {
    headers: {
      Accept: "application/atom+xml, application/xml, text/xml",
    },
  });

  const entries = extractAtomEntries(xml);

  return entries.slice(0, pageSize).map((entry) => {
    const title =
      getXmlTag(entry, "title") ||
      "Untitled judgment";

    const id =
      getXmlTag(entry, "id") ||
      "";

    const updated =
      getXmlTag(entry, "updated") ||
      getXmlTag(entry, "published") ||
      null;

    const tnaUri = extractTnaUri(entry);

    // HTML or normal alternate link.
    const htmlLink = extractAtomLink(entry);

    // Exact XML judgment link supplied by the Atom feed.
    const xmlLink = extractAtomLink(
      entry,
      "application/akn+xml"
    );

    const safeHtmlLink = getSafeUKUrl(htmlLink);
    const safeXmlLink = getSafeUKXmlUrl(xmlLink);

    let uri = tnaUri || id;

    if (uri) {
      try {
        if (uri.startsWith("http")) {
          const parsed = new URL(uri);

          if (
            parsed.protocol === "https:" &&
            parsed.hostname === "caselaw.nationalarchives.gov.uk"
          ) {
            uri = parsed.pathname;
          } else {
            uri = "";
          }
        }
      } catch {
        uri = "";
      }
    }

    if (uri && !uri.startsWith("/")) {
      uri = `/${uri}`;
    }

    return {
      id: id || uri,
      title,
      date: updated,
      uri,
      sourceUrl:
        safeHtmlLink ||
        (uri ? `${UK_CASELAW_API}${uri}` : UK_CASELAW_API),
      xmlUrl: safeXmlLink,
      jurisdiction: "UK",
    };
  });
}

/* -------------------------------------------------------------------------- */
/* UK — JUDGMENT XML RETRIEVAL                                                */
/* -------------------------------------------------------------------------- */

async function fetchUKJudgment(
  documentUri: string,
  xmlUrl?: string
): Promise<UKJudgmentDocument> {
  if (!documentUri || typeof documentUri !== "string") {
    throw new Error("A UK judgment document URI is required.");
  }

  let safeDocumentUri = documentUri.trim();
  let documentUrl: string;

  /*
   * Preferred method:
   * Use the exact application/akn+xml URL returned by the Atom feed.
   * This avoids constructing an incorrect URL from a UUID.
   */

  if (xmlUrl) {
    const safeXmlUrl = getSafeUKXmlUrl(xmlUrl);

    if (!safeXmlUrl) {
      throw new Error("Invalid UK judgment XML URL.");
    }

    documentUrl = safeXmlUrl;

    const parsedXmlUrl = new URL(safeXmlUrl);

    safeDocumentUri = parsedXmlUrl.pathname.replace(
      /\/data\.xml$/,
      ""
    );
  } else {
    /*
     * Backward-compatible fallback:
     * Construct /data.xml from the supplied document URI.
     */

    if (safeDocumentUri.startsWith("http")) {
      let parsed: URL;

      try {
        parsed = new URL(safeDocumentUri);
      } catch {
        throw new Error("Invalid UK judgment document URL.");
      }

      if (
        parsed.protocol !== "https:" ||
        parsed.hostname !== "caselaw.nationalarchives.gov.uk"
      ) {
        throw new Error("UK judgment URL is not from the National Archives.");
      }

      safeDocumentUri = parsed.pathname;
    }

    if (
      !safeDocumentUri.startsWith("/") ||
      safeDocumentUri.includes("..") ||
      safeDocumentUri.includes("\\") ||
      safeDocumentUri.includes("\0")
    ) {
      throw new Error("Invalid UK judgment document URI.");
    }

    safeDocumentUri = safeDocumentUri.replace(/\/+$/, "");

    if (safeDocumentUri.endsWith("/data.xml")) {
      documentUrl = `${UK_CASELAW_API}${safeDocumentUri}`;
      safeDocumentUri = safeDocumentUri.replace(/\/data\.xml$/, "");
    } else {
      documentUrl =
        `${UK_CASELAW_API}${safeDocumentUri}/data.xml`;
    }
  }

  const xml = await fetchText(documentUrl, {
    headers: {
      Accept: "application/akn+xml, application/xml, text/xml",
    },
  });

  const title =
    getXmlTag(xml, "FRBRname") ||
    getXmlTag(xml, "docTitle") ||
    getXmlTag(xml, "title") ||
    "Untitled UK judgment";

  return {
    jurisdiction: "UK",
    title: decodeXml(title),
    uri: safeDocumentUri,
    xml,
    source: "The National Archives — Find Case Law",
    sourceUrl: `${UK_CASELAW_API}${safeDocumentUri}`,
    xmlUrl: documentUrl,
  };
}
/* -------------------------------------------------------------------------- */
/* INDIA — SOURCE DIRECTORY                                                   */
/* -------------------------------------------------------------------------- */

router.get("/india/sources", (_req: Request, res: Response) => {
  return res.json({
    success: true,
    jurisdiction: "INDIA",
    automatedSearch: true,
    judgmentRetrieval: true,
    computationalAnalysis: false,
    sources: JURISDICTION_SOURCES.INDIA,
    connector: getKanoonConnectorStatus(),
  });
});

/* -------------------------------------------------------------------------- */
/* USA — SOURCE DIRECTORY                                                     */
/* -------------------------------------------------------------------------- */

router.get("/usa/sources", (_req: Request, res: Response) => {
  return res.json({
    success: true,
    jurisdiction: "USA",
    automatedSearch: true,
    judgmentRetrieval: true,
    computationalAnalysis: false,
    tokenConfigured: Boolean(process.env.COURTLISTENER_API_TOKEN),
    sources: JURISDICTION_SOURCES.USA,
  });
});

/* -------------------------------------------------------------------------- */
/* USA — SEARCH ROUTE                                                         */
/* -------------------------------------------------------------------------- */

router.get("/usa/search", async (req: Request, res: Response) => {
  try {
    const query = cleanString(req.query.q);

    if (!query) {
      return res.status(400).json({
        success: false,
        error: "Search query is required.",
      });
    }

    const page = validatePagination(req.query.page, 1);
    const pageSize = validatePagination(
      req.query.limit,
      DEFAULT_PAGE_SIZE
    );

    const results = await searchCourtListener(
      query,
      Math.min(pageSize, MAX_PAGE_SIZE),
      page
    );

    return res.json({
      success: true,
      jurisdiction: "USA",
      query,
      count: results.length,
      page,
      results,
      source: "CourtListener",
    });
  } catch (error) {
    return res.status(getErrorStatus(error)).json({
      success: false,
      error: getErrorMessage(error),
    });
  }
});

/* -------------------------------------------------------------------------- */
/* USA — JUDGMENT RETRIEVAL ROUTE                                             */
/* -------------------------------------------------------------------------- */

router.get(
  "/usa/judgment/:clusterId",
  async (req: Request, res: Response) => {
    try {
      const judgment = await fetchCourtListenerJudgment(
        req.params.clusterId
      );

      return res.json(judgment);
    } catch (error) {
      return res.status(getErrorStatus(error)).json({
        success: false,
        error: getErrorMessage(error),
      });
    }
  }
);

/* -------------------------------------------------------------------------- */
/* UK — SOURCE DIRECTORY                                                      */
/* -------------------------------------------------------------------------- */

router.get("/uk/sources", (_req: Request, res: Response) => {
  return res.json({
    success: true,
    jurisdiction: "UK",
    automatedSearch: true,
    judgmentRetrieval: true,
    computationalAnalysis: UK_COMPUTATIONAL_ANALYSIS_ENABLED,
    licensingNotice:
      "UK Find Case Law search and individual judgment retrieval are enabled. Bulk computational or AI analysis remains disabled pending applicable permission and licensing review.",
    sources: JURISDICTION_SOURCES.UK,
    documentation: UK_CASELAW_DOCUMENTATION,
  });
});

/* -------------------------------------------------------------------------- */
/* UK — SEARCH ROUTE                                                          */
/* -------------------------------------------------------------------------- */

router.get("/uk/search", async (req: Request, res: Response) => {
  try {
    const query = cleanString(req.query.q);

    if (!query) {
      return res.status(400).json({
        success: false,
        error: "Search query is required.",
      });
    }

    const page = validatePagination(req.query.page, 1);
    const pageSize = validatePagination(
      req.query.limit,
      DEFAULT_PAGE_SIZE
    );

    const results = await searchUKCaseLaw(
      query,
      page,
      Math.min(pageSize, MAX_PAGE_SIZE)
    );

    return res.json({
      success: true,
      jurisdiction: "UK",
      query,
      count: results.length,
      page,
      results,
      source: "The National Archives — Find Case Law",
      computationalAnalysisEnabled:
        UK_COMPUTATIONAL_ANALYSIS_ENABLED,
    });
  } catch (error) {
    return res.status(getErrorStatus(error)).json({
      success: false,
      error: getErrorMessage(error),
    });
  }
});

/* -------------------------------------------------------------------------- */
/* UK — JUDGMENT RETRIEVAL ROUTE                                              */
/* -------------------------------------------------------------------------- */

router.get("/uk/judgment", async (req: Request, res: Response) => {
  try {
    const uri = cleanString(req.query.uri);
    const xmlUrl = cleanString(req.query.xmlUrl);

    if (!uri) {
      return res.status(400).json({
        success: false,
        error: "UK judgment URI is required.",
      });
    }

    const judgment = await fetchUKJudgment(
      uri,
      xmlUrl || undefined
    );

    return res.json({
      success: true,
      ...judgment,
    });
  } catch (error) {
    return res.status(getErrorStatus(error)).json({
      success: false,
      error: getErrorMessage(error),
    });
  }
});

/* -------------------------------------------------------------------------- */
/* UAE — SOURCE DIRECTORY                                                     */
/* -------------------------------------------------------------------------- */

router.get("/uae/sources", (_req: Request, res: Response) => {
  return res.json({
    success: true,
    jurisdiction: "UAE",
    automatedSearch: false,
    judgmentRetrieval: false,
    computationalAnalysis: false,
    notice:
      "The UAE sources are listed for reference. Automated judgment search and retrieval are not enabled through this directory.",
    sources: JURISDICTION_SOURCES.UAE,
  });
});

/* -------------------------------------------------------------------------- */
/* GLOBAL — ALL JURISDICTION SOURCES                                          */
/* -------------------------------------------------------------------------- */

router.get("/sources", (_req: Request, res: Response) => {
  return res.json({
    success: true,
    jurisdictions: JURISDICTION_DIRECTORY,
  });
});

/* -------------------------------------------------------------------------- */
/* GLOBAL — CONNECTOR STATUS                                                  */
/* -------------------------------------------------------------------------- */

router.get("/status", (_req: Request, res: Response) => {
  return res.json({
    success: true,
    service: "LawVise Global Case-Law Engine",
    version: "1.1.0",
    jurisdictions: {
      INDIA: {
        available: true,
        automatedSearch: true,
        judgmentRetrieval: true,
        computationalAnalysis: false,
        apiKeyRequired: false,
        connector: getKanoonConnectorStatus(),
      },

      USA: {
        available: Boolean(
          process.env.COURTLISTENER_API_TOKEN
        ),
        automatedSearch: Boolean(
          process.env.COURTLISTENER_API_TOKEN
        ),
        judgmentRetrieval: Boolean(
          process.env.COURTLISTENER_API_TOKEN
        ),
        computationalAnalysis: false,
        apiKeyRequired: true,
      },

      UK: {
        available: true,
        automatedSearch: true,
        judgmentRetrieval: true,
        computationalAnalysis:
          UK_COMPUTATIONAL_ANALYSIS_ENABLED,
        apiKeyRequired: false,
        source: "The National Archives — Find Case Law",
      },

      UAE: {
        available: true,
        automatedSearch: false,
        judgmentRetrieval: false,
        computationalAnalysis: false,
        apiKeyRequired: false,
        mode: "Official source directory",
      },
    },
  });
});

/* -------------------------------------------------------------------------- */
/* EXPORT ROUTER                                                              */
/* -------------------------------------------------------------------------- */

export default router;
