import { Router } from "express";
import { requireAuth, AuthenticatedRequest } from "../../middlewares/requireAuth";
import { LegalResearchBody } from "@workspace/api-zod";
import { callAI } from "../../lib/ai";

import {
  reserveAIUsage,
  completeAIUsage,
  refundAIUsage,
} from "../../lib/aiUsage";

import {
  searchKanoonJudgments,
  normalizeKanoonJudgments,
} from "../../services/jurisdictions/kanoonIndiaConnector";

import {
  searchCourtListener,
  searchUKCaseLaw,
} from "./global-cases";

const router = Router();

type ResearchEvidence = {
  jurisdiction: string;
  source: string;
  results: any[];
  notice?: string;
};

function normalizeJurisdiction(value: string): string {
  const jurisdiction = value.trim().toLowerCase();

  if (["india", "in"].includes(jurisdiction)) return "India";
  if (["usa", "us", "united states", "united states of america"].includes(jurisdiction)) {
    return "USA";
  }
  if (["uk", "united kingdom", "england and wales"].includes(jurisdiction)) {
    return "UK";
  }
  if (["uae", "united arab emirates"].includes(jurisdiction)) return "UAE";

  return value;
}

async function retrieveCaseLaw(
  query: string,
  jurisdiction: string
): Promise<ResearchEvidence> {
  if (jurisdiction === "India") {
    const response = await searchKanoonJudgments({
      q: query,
      limit: 20,
    });

    const rawResults = Array.isArray(response?.data)
      ? response.data
      : [];

    const results = normalizeKanoonJudgments(rawResults);

    return {
      jurisdiction: "India",
      source: "Kanoon API",
      results,
      notice:
        "Retrieved records are unverified. Independently check the original judgment and citation before relying on them.",
    };
  }

  if (jurisdiction === "USA") {
    const response = await searchCourtListener(query, 10, 1);

    return {
      jurisdiction: "USA",
      source: "CourtListener",
      results: Array.isArray(response?.results)
        ? response.results
        : [],
      notice:
        "Search results are retrieved from CourtListener. Verify the judgment and citation against the original source.",
    };
  }

  if (jurisdiction === "UK") {
    const response = await searchUKCaseLaw(query, 1, 10);

    return {
      jurisdiction: "UK",
      source: "The National Archives — Find Case Law",
      results: Array.isArray(response?.results)
        ? response.results
        : [],
      notice:
        "Only search metadata is used here. UK judgment text is not submitted to AI because computational analysis remains disabled pending permission.",
    };
  }

  if (jurisdiction === "UAE") {
    return {
      jurisdiction: "UAE",
      source: "Official UAE judicial portals",
      results: [],
      notice:
        "Automated UAE case-law retrieval is not currently enabled. No case names or citations have been generated.",
    };
  }

  throw new Error(`Unsupported jurisdiction: ${jurisdiction}`);
}

const RESEARCH_SYSTEM_PROMPT = `
You are LawVise, a professional legal research assistant.

IMPORTANT RULES:

1. Use only the supplied research evidence when discussing retrieved cases.
2. Never invent case names, citations, courts, judges, dates, statutory provisions or quotations.
3. Never claim that a case is verified unless the supplied evidence explicitly confirms verification.
4. Do not create fictional citations to fill missing information.
5. If the evidence is insufficient, clearly say so.
6. Distinguish binding precedent from persuasive authority only when the supplied information supports that distinction.
7. Do not invent match percentages or confidence scores.
8. Explain the legal principles and practical implications carefully.
9. Respond in the requested language.
10. Do not claim that a database was searched if no evidence from that database was supplied.

Return ONLY valid JSON in this structure:

{
  "overview": "Research overview",
  "cases": [
    {
      "title": "Case name exactly as supplied",
      "citation": "Citation if supplied, otherwise Not provided",
      "court": "Court if supplied, otherwise Not provided",
      "coram": "Not provided unless supported by evidence",
      "date": "Date if supplied, otherwise Not provided",
      "category": "Category only if supported",
      "facts": "Facts supported by the supplied evidence",
      "statutes": "Relevant provisions only if supported",
      "ratio": "Legal principle supported by the evidence",
      "implications": "Practical legal implications"
    }
  ],
  "limitations": []
}

Do not include markdown fences or conversational text.
`;

router.post(
  "/research",
  requireAuth,
  async (req, res): Promise<void> => {
    const parsed = LegalResearchBody.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: parsed.error.message,
      });
      return;
    }

    const userId = (req as AuthenticatedRequest).userId;

    let reservationId: string | undefined;

    try {
      const trial = await reserveAIUsage(userId, "research");

      if (!trial.allowed) {
        res.status(403).json({
          success: false,
          error: "FREE_TRIAL_EXHAUSTED",
          feature: "research",
          message:
            "You have used all 7 free Legal Research searches.",
          remaining: 0,
        });
        return;
      }

      reservationId = trial.reservationId;

      const {
        query,
        jurisdiction: requestedJurisdiction,
        researchType,
        language,
      } = parsed.data;

      const jurisdiction = normalizeJurisdiction(
        requestedJurisdiction ?? "India"
      );

      const selectedLanguage = language ?? "English";

      /*
       * This version currently integrates case-law retrieval.
       * Statute and general research are not yet connected
       * to dedicated legislation databases.
       */

      if (researchType !== "case_law") {
        res.status(400).json({
          success: false,
          error: "RESEARCH_TYPE_NOT_YET_SUPPORTED",
          message:
            "This update currently supports Case Law research. Statute, Constitution and General research integrations will be added separately.",
        });

        await refundAIUsage(reservationId);
        reservationId = undefined;
        return;
      }

      const evidence = await retrieveCaseLaw(
        query,
        jurisdiction
      );

      /*
       * UK: return search metadata only.
       * Do not submit UK judgment text to AI.
       */

      if (jurisdiction === "UK") {
        await completeAIUsage(reservationId);

        res.status(200).json({
          success: true,
          result: {
            overview:
              "UK case-law search results retrieved from The National Archives.",
            cases: evidence.results,
            limitations: [
              evidence.notice,
              "AI analysis of UK judgment text is disabled pending permission.",
            ],
          },
          sourceInformation: {
            jurisdiction,
            source: evidence.source,
            resultCount: evidence.results.length,
          },
          remaining: trial.remaining,
          isTester: trial.isTester,
        });

        return;
      }

      /*
       * UAE: no automated case-law retrieval is enabled.
       */

      if (jurisdiction === "UAE") {
        await completeAIUsage(reservationId);

        res.status(200).json({
          success: true,
          result: {
            overview:
              "Automated UAE case-law retrieval is not currently available in LawVise.",
            cases: [],
            limitations: [evidence.notice],
          },
          sourceInformation: {
            jurisdiction,
            source: evidence.source,
            resultCount: 0,
          },
          remaining: trial.remaining,
          isTester: trial.isTester,
        });

        return;
      }

      /*
       * India and USA:
       * AI receives retrieved case metadata as evidence.
       * It must not invent missing case details.
       */

      if (evidence.results.length === 0) {
        await completeAIUsage(reservationId);

        res.status(200).json({
          success: true,
          result: {
            overview:
              "No matching case-law records were returned by the connected source.",
            cases: [],
            limitations: [
              "No matching records were retrieved.",
              "Try a more specific legal query or different search terms.",
            ],
          },
          sourceInformation: {
            jurisdiction,
            source: evidence.source,
            resultCount: 0,
          },
          remaining: trial.remaining,
          isTester: trial.isTester,
        });

        return;
      }

      const userPrompt = `
LEGAL RESEARCH QUERY:
${query}

JURISDICTION:
${jurisdiction}

RESPONSE LANGUAGE:
${selectedLanguage}

RESEARCH TYPE:
Case Law

RETRIEVED EVIDENCE:
${JSON.stringify(evidence.results, null, 2)}

SOURCE NOTICE:
${evidence.notice}

Prepare a legal research analysis using only the retrieved evidence.

Do not invent missing case details.
If a field is not available, write "Not provided".
If the evidence does not establish a legal proposition, say so.
`;

      const fullOutput = await callAI(
        RESEARCH_SYSTEM_PROMPT,
        userPrompt,
        jurisdiction
      );

      let cleanedOutput = fullOutput.trim();

      cleanedOutput = cleanedOutput
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();

      let parsedResult: any;

      try {
        parsedResult = JSON.parse(cleanedOutput);
      } catch {
        throw new Error(
          "AI returned an invalid JSON response."
        );
      }

      if (
        !parsedResult ||
        typeof parsedResult !== "object" ||
        !Array.isArray(parsedResult.cases)
      ) {
        throw new Error(
          "AI returned an unexpected research response structure."
        );
      }

      await completeAIUsage(reservationId);

      res.status(200).json({
        success: true,
        result: parsedResult,
        sourceInformation: {
          jurisdiction,
          source: evidence.source,
          resultCount: evidence.results.length,
          notice: evidence.notice,
        },
        remaining: trial.remaining,
        isTester: trial.isTester,
      });
    } catch (err) {
      if (reservationId) {
        try {
          await refundAIUsage(reservationId);
        } catch (refundError) {
          req.log.error(
            { err: refundError },
            "Failed to refund Legal Research trial"
          );
        }
      }

      req.log.error(
        { err },
        "Legal research failed"
      );

      res.status(500).json({
        success: false,
        error:
          "Legal research failed. Please try again. Your trial credit has been refunded if the request failed.",
      });
    }
  }
);

export default router;
