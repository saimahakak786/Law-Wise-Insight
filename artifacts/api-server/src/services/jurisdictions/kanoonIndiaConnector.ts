import {
  normalizeLegalSource,
  type LegalSource,
} from "./sourceNormalizer";

/**
 * LAWISE - KANOON INDIA CONNECTOR
 *
 * API: https://api.kanoon.dev
 *
 * Supports:
 * - Judgment search
 * - Judgment listing
 * - Individual judgment retrieval
 * - Judgment full-text retrieval
 * - Acts listing and search
 * - Act details
 * - Act sections
 * - Live API coverage
 *
 * No API key is required according to the supplied API specification.
 */

const KANOON_API = "https://api.kanoon.dev";

const REQUEST_TIMEOUT = 20000;

/* --------------------------------
   TYPES
-------------------------------- */

export interface KanoonSearchOptions {
  q: string;
  court?: string;
  case_type?: string;
  cnr?: string;
  from?: string;
  to?: string;
  limit?: number;
  page?: string;
}

export interface KanoonListOptions {
  court?: string;
  case_type?: string;
  cnr?: string;
  from?: string;
  to?: string;
  limit?: number;
  starting_after?: string;
}

export interface KanoonJudgment {
  id: string;
  object: "judgment";
  url: string;
  html_url: string;

  court: {
    id: string;
    name: string;
    bench: string | null;
  };

  cnr: string | null;
  title: string;
  case_type: string | null;
  case_number: string | null;

  parties: {
    petitioner: string | null;
    respondent: string | null;
  };

  judges: string[];
  author_judge: string | null;
  decision_date: string | null;
  disposal: string | null;
  citations: string[];
  description: string | null;
  languages: string[];

  text: {
    status: "not_parsed" | "ready" | "unavailable";
    page_count: number | null;
    url: string;
  };

  source: {
    dataset: string;
    dataset_url: string;
    original_source: string;
    pdf_url: string;
    license: "CC-BY-4.0";
    license_url: string;
    attribution: string;
  };
}

export interface KanoonJudgmentSearchResponse {
  object: "search_result";
  url: string;
  data: Array<
    KanoonJudgment & {
      search?: {
        rank?: number;
        highlight?: string;
        highlight_page?: number | null;
        matched_in?: string[];
        matched_terms?: string[];
      };
    }
  >;
  match: "all_terms" | "some_terms" | "cnr" | "none";
  hints: string[];
  has_more: boolean;
  next_page: string | null;
  next_url: string | null;
  searched_fields: string[];
  coverage_url: string;
  notice: string;
}

export interface KanoonJudgmentListResponse {
  object: "list";
  url: string;
  data: KanoonJudgment[];
  has_more: boolean;
  next_url: string | null;
  coverage_url: string;
  notice: string;
}

export interface KanoonJudgmentTextResponse {
  object: "judgment_text";
  judgment: string;
  url: string;
  judgment_url: string;
  html_url: string;
  status: "ready";
  page_count: number;
  extracted_at: string;
  extractor: string;
  pdf_sha256: string;
  pages: Array<{
    number: number;
    text: string;
  }>;
  source: Record<string, unknown>;
  notice: string;
}

export interface KanoonCoverageResponse {
  scope: "partial";
  complete: false;
  documents: number;
  searchable_documents: number;
  sources: Array<Record<string, unknown>>;
  slices: Array<Record<string, unknown>>;
}

export interface KanoonAct {
  object: "act";
  id: string;
  title: string;
  short_title: string;
  abbreviations: string[];
  act_number: string | null;
  enacted: string;
  in_force_from: string;
  status: "in_force" | "repealed";
  repealed: Record<string, unknown> | null;
  unit: "section" | "article";
  source: Record<string, unknown>;
  section_count: number;
  in_force_count: number;
  url: string;
  html_url: string;
  sections_url: string;
}

export interface KanoonSection {
  object: "section";
  act: string;
  number: string;
  citation: string;
  heading: string;
  status: "in_force" | "omitted" | "repealed";
  chapter: Record<string, unknown> | null;
  text: string;
  paragraphs: Array<{
    path: string | null;
    text: string;
  }>;
  footnotes: Array<Record<string, unknown>>;
  references: Array<Record<string, unknown>>;
  cited_by: Array<Record<string, unknown>>;
  corresponds_to: Array<Record<string, unknown>>;
  faults: Array<Record<string, unknown>>;
  source: Record<string, unknown>;
  previous_url: string | null;
  next_url: string | null;
  html_url: string;
  text_url: string;
}

export interface KanoonSectionListResponse {
  data: KanoonSection[];
  has_more: boolean;
  next_url: string | null;
}

/* --------------------------------
   COMMON API REQUEST
-------------------------------- */

async function kanoonRequest<T>(
  endpoint: string,
  params?: Record<string, string | number | undefined>
): Promise<T> {
  const url = new URL(`${KANOON_API}${endpoint}`);

  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    });
  }

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT
  );

  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    const responseText = await response.text();

    let data: any;

    try {
      data = responseText ? JSON.parse(responseText) : {};
    } catch {
      throw new Error(
        "Kanoon API returned an invalid JSON response."
      );
    }

    if (!response.ok) {
      const message =
        data?.error?.message ||
        `Kanoon API request failed: HTTP ${response.status}`;

      throw new Error(message);
    }

    return data as T;
  } finally {
    clearTimeout(timeout);
  }
}

/* --------------------------------
   1. API COVERAGE
-------------------------------- */

export async function getKanoonCoverage(): Promise<KanoonCoverageResponse> {
  return kanoonRequest<KanoonCoverageResponse>(
    "/v1/coverage"
  );
}

/* --------------------------------
   2. SEARCH JUDGMENTS
-------------------------------- */

export async function searchKanoonJudgments(
  options: KanoonSearchOptions
): Promise<KanoonJudgmentSearchResponse> {
  if (!options.q?.trim()) {
    throw new Error("Judgment search query is required.");
  }

  return kanoonRequest<KanoonJudgmentSearchResponse>(
    "/v1/judgments/search",
    {
      q: options.q.trim(),
      court: options.court,
      case_type: options.case_type,
      cnr: options.cnr,
      from: options.from,
      to: options.to,
      limit: options.limit ?? 20,
      page: options.page,
    }
  );
}

/* --------------------------------
   3. LIST JUDGMENTS
-------------------------------- */

export async function listKanoonJudgments(
  options: KanoonListOptions = {}
): Promise<KanoonJudgmentListResponse> {
  return kanoonRequest<KanoonJudgmentListResponse>(
    "/v1/judgments",
    {
      court: options.court,
      case_type: options.case_type,
      cnr: options.cnr,
      from: options.from,
      to: options.to,
      limit: options.limit ?? 20,
      starting_after: options.starting_after,
    }
  );
}

/* --------------------------------
   4. GET INDIVIDUAL JUDGMENT
-------------------------------- */

export async function getKanoonJudgment(
  id: string
): Promise<KanoonJudgment> {
  if (!id?.trim()) {
    throw new Error("Judgment ID is required.");
  }

  return kanoonRequest<KanoonJudgment>(
    `/v1/judgments/${encodeURIComponent(id)}`
  );
}

/* --------------------------------
   5. GET FULL JUDGMENT TEXT
-------------------------------- */

export async function getKanoonJudgmentText(
  id: string,
  maxAttempts = 3
): Promise<KanoonJudgmentTextResponse> {
  if (!id?.trim()) {
    throw new Error("Judgment ID is required.");
  }

  const endpoint =
    `${KANOON_API}/v1/judgments/${encodeURIComponent(id)}/text`;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();

    const timeout = setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT
    );

    let response: Response;

    try {
      response = await fetch(endpoint, {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    const responseText = await response.text();

    let data: any;

    try {
      data = responseText ? JSON.parse(responseText) : {};
    } catch {
      throw new Error(
        "Kanoon returned invalid judgment text data."
      );
    }

    if (response.status === 202) {
      if (attempt === maxAttempts) {
        throw new Error(
          "Judgment text is still processing. Please try again later."
        );
      }

      const retrySeconds = Math.max(
        1,
        Math.min(
          Number(data.retry_after_seconds) || 3,
          30
        )
      );

      await new Promise((resolve) =>
        setTimeout(resolve, retrySeconds * 1000)
      );

      continue;
    }

    if (!response.ok) {
      throw new Error(
        data?.error?.message ||
        `Kanoon text request failed: HTTP ${response.status}`
      );
    }

    if (data.status !== "ready") {
      throw new Error(
        "Judgment text is not ready."
      );
    }

    return data as KanoonJudgmentTextResponse;
  }

  throw new Error("Unable to retrieve judgment text.");
}

/* --------------------------------
   6. LIST INDIAN ACTS
-------------------------------- */

export async function getKanoonActs(): Promise<{
  object: "list";
  data: KanoonAct[];
}> {
  return kanoonRequest(
    "/v1/acts"
  );
}

/* --------------------------------
   7. SEARCH INDIAN ACTS
-------------------------------- */

export async function searchKanoonStatutes(
  q: string,
  options?: {
    act?: string;
    status?: "in_force" | "omitted" | "repealed";
    limit?: number;
  }
): Promise<{
  object: "list";
  data: Array<Record<string, unknown>>;
}> {
  if (!q?.trim()) {
    throw new Error("Statute search query is required.");
  }

  return kanoonRequest(
    "/v1/acts/search",
    {
      q: q.trim(),
      act: options?.act,
      status: options?.status,
      limit: options?.limit ?? 10,
    }
  );
}

/* --------------------------------
   8. GET INDIVIDUAL ACT
-------------------------------- */

export async function getKanoonAct(
  act: string
): Promise<KanoonAct> {
  if (!act?.trim()) {
    throw new Error("Act ID is required.");
  }

  return kanoonRequest<KanoonAct>(
    `/v1/acts/${encodeURIComponent(act)}`
  );
}

/* --------------------------------
   9. GET ACT SECTIONS
-------------------------------- */

export async function getKanoonActSections(
  act: string,
  options?: {
    limit?: number;
    starting_after?: string;
  }
): Promise<KanoonSectionListResponse> {
  if (!act?.trim()) {
    throw new Error("Act ID is required.");
  }

  return kanoonRequest<KanoonSectionListResponse>(
    `/v1/acts/${encodeURIComponent(act)}/sections`,
    {
      limit: options?.limit ?? 10,
      starting_after: options?.starting_after,
    }
  );
}

/* --------------------------------
   10. GET INDIVIDUAL ACT SECTION
-------------------------------- */

export async function getKanoonActSection(
  act: string,
  number: string
): Promise<KanoonSection> {
  if (!act?.trim() || !number?.trim()) {
    throw new Error("Act ID and section number are required.");
  }

  return kanoonRequest<KanoonSection>(
    `/v1/acts/${encodeURIComponent(act)}/sections/${encodeURIComponent(number)}`
  );
}

/* --------------------------------
   11. NORMALISE JUDGMENT
-------------------------------- */

export function normalizeKanoonJudgment(
  judgment: KanoonJudgment
): LegalSource {
  const sourceUrl =
    judgment.html_url ||
    judgment.source?.original_source ||
    judgment.url;

  return normalizeLegalSource({
    id: `KANOON-${judgment.id}`,
    jurisdiction: "INDIA",
    sourceType: "CASE",
    title: judgment.title,
    citation: judgment.citations?.[0] || undefined,
    court: judgment.court?.name || undefined,
    decisionDate: judgment.decision_date || undefined,
    sourceUrl,
    verificationStatus: "UNVERIFIED",
    retrievedAt: new Date().toISOString(),

    metadata: {
      provider: "Kanoon API",
      cnr: judgment.cnr,
      caseType: judgment.case_type,
      caseNumber: judgment.case_number,
      parties: judgment.parties,
      judges: judgment.judges,
      authorJudge: judgment.author_judge,
      disposal: judgment.disposal,
      citations: judgment.citations,
      languages: judgment.languages,
      textStatus: judgment.text?.status,
      pageCount: judgment.text?.page_count,
      originalSource: judgment.source?.original_source,
      pdfUrl: judgment.source?.pdf_url,
      license: judgment.source?.license,
      attribution: judgment.source?.attribution,
    },
  });
}

/* --------------------------------
   12. NORMALISE MULTIPLE JUDGMENTS
-------------------------------- */

export function normalizeKanoonJudgments(
  judgments: KanoonJudgment[]
): LegalSource[] {
  return judgments.map(normalizeKanoonJudgment);
}

/* --------------------------------
   13. NORMALISE ACT
-------------------------------- */

export function normalizeKanoonAct(
  act: KanoonAct
): LegalSource {
  return normalizeLegalSource({
    id: `KANOON-ACT-${act.id}`,
    jurisdiction: "INDIA",
    sourceType: "LEGISLATION",
    title: act.title,
    citation: act.short_title || undefined,
    sourceUrl: act.html_url || act.url,
    verificationStatus: "UNVERIFIED",
    retrievedAt: new Date().toISOString(),

    metadata: {
      provider: "Kanoon API",
      actId: act.id,
      actNumber: act.act_number,
      enacted: act.enacted,
      inForceFrom: act.in_force_from,
      status: act.status,
      unit: act.unit,
      sectionCount: act.section_count,
      inForceCount: act.in_force_count,
      source: act.source,
    },
  });
}

/* --------------------------------
   14. NORMALISE ACT SECTION
-------------------------------- */

export function normalizeKanoonSection(
  section: KanoonSection
): LegalSource {
  return normalizeLegalSource({
    id: `KANOON-SECTION-${section.act}-${section.number}`,
    jurisdiction: "INDIA",
    sourceType: "LEGISLATION",
    title:
      `${section.citation}: ${section.heading}`,
    citation: section.citation,
    sourceUrl: section.html_url,
    fullText: section.text,
    verificationStatus: "UNVERIFIED",
    retrievedAt: new Date().toISOString(),

    metadata: {
      provider: "Kanoon API",
      act: section.act,
      sectionNumber: section.number,
      status: section.status,
      chapter: section.chapter,
      paragraphs: section.paragraphs,
      footnotes: section.footnotes,
      references: section.references,
      citedBy: section.cited_by,
      correspondsTo: section.corresponds_to,
      faults: section.faults,
      source: section.source,
    },
  });
}

/* --------------------------------
   15. CONNECTOR STATUS
-------------------------------- */

export interface KanoonConnectorStatus {
  success: boolean;
  jurisdiction: "INDIA";
  provider: string;
  automatedSearch: true;
  apiBase: string;
  apiKeyRequired: false;
  coverage: "PARTIAL";
  message: string;
}

export function getKanoonConnectorStatus(): KanoonConnectorStatus {
  return {
    success: true,
    jurisdiction: "INDIA",
    provider: "Kanoon API",
    automatedSearch: true,
    apiBase: KANOON_API,
    apiKeyRequired: false,
    coverage: "PARTIAL",
    message:
      "Kanoon API integration module is available. Actual searchable coverage must be checked through the live coverage endpoint.",
  };
}
