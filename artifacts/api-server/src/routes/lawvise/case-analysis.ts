import { Router, Request, Response } from "express";
import { z } from "zod";

import {
  requireAuth,
  AuthenticatedRequest,
} from "../../middlewares/requireAuth";

import { callAI } from "../../lib/ai";

import {
  reserveAIUsage,
  completeAIUsage,
  refundAIUsage,
} from "../../lib/aiUsage";

const router: Router = Router();

/**
 * CASE ANALYSIS REQUEST
 *
 * The frontend sends the text of the judgment selected
 * by the user, together with its available source details.
 */

const CaseAnalysisBody = z.object({
  judgmentText: z.string().min(100).max(25000),

  jurisdiction: z.enum([
    "India",
    "USA",
    "UK",
    "UAE",
  ]),

  caseTitle: z.string().max(1000).optional(),

  citation: z.string().max(500).optional(),

  court: z.string().max(500).optional(),

  decisionDate: z.string().max(100).optional(),

  sourceUrl: z.string().max(2000).optional(),

  analysisType: z.enum([
    "full_analysis",
    "ratio_decidendi",
    "legal_issues",
    "arguments",
    "precedent_value",
    "case_summary",
  ]).default("full_analysis"),

  language: z.string().max(50).default("English"),
});

const ANALYSIS_INSTRUCTIONS: Record<string, string> = {
  full_analysis: `
Prepare a structured legal analysis covering:

1. CASE OVERVIEW
2. MATERIAL FACTS
3. PROCEDURAL HISTORY (if available)
4. ISSUES BEFORE THE COURT
5. ARGUMENTS OF THE PARTIES (if available)
6. COURT'S REASONING
7. RATIO DECIDENDI
8. FINAL DECISION AND RELIEF
9. IMPORTANT LEGAL PRINCIPLES
10. PRACTICAL LEGAL SIGNIFICANCE
11. LIMITATIONS OR UNANSWERED QUESTIONS
`,

  ratio_decidendi: `
Identify and explain:

1. The central legal question.
2. The rule or principle applied by the court.
3. The reasoning supporting the decision.
4. The ratio decidendi.
5. Any observations that appear to be obiter dicta.

Do not confuse observations with binding legal principles.
`,

  legal_issues: `
Identify:

1. Main questions of law.
2. Material questions of fact.
3. Issues considered by the court.
4. Legal principles applied.
5. Issues left unresolved.
`,

  arguments: `
Explain:

1. Arguments of the petitioner/appellant.
2. Arguments of the respondent.
3. Relevant submissions recorded in the judgment.
4. How the court dealt with those arguments.
5. Any arguments that cannot be identified from the supplied text.

Do not invent submissions.
`,

  precedent_value: `
Analyse:

1. The legal principle established or applied.
2. Whether the judgment expressly discusses earlier precedents.
3. How those precedents were treated.
4. The possible precedential significance.
5. Any limitations on determining its binding value.

Do not claim that a case is binding without sufficient information about the court and jurisdiction.
`,

  case_summary: `
Provide a concise but complete case summary covering:

1. Case name and citation, if supplied.
2. Court and date, if supplied.
3. Material facts.
4. Main legal issue.
5. Court's reasoning.
6. Final decision.
7. Important legal principle.
`,
};

router.post(
  "/case-analysis",
  requireAuth,
  async (
    req: Request,
    res: Response
  ): Promise<void> => {

    let reservationId: string | undefined;

    try {
      const parsed = CaseAnalysisBody.safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: "Invalid case analysis request.",
          details: parsed.error.message,
        });
        return;
      }

      const {
        judgmentText,
        jurisdiction,
        caseTitle,
        citation,
        court,
        decisionDate,
        sourceUrl,
        analysisType,
        language,
      } = parsed.data;

      /**
       * UK restriction:
       * UK judgment text must not be sent to AI
       * until the required permission is obtained.
       */

      if (jurisdiction === "UK") {
        res.status(403).json({
          success: false,
          error: "UK_AI_ANALYSIS_DISABLED",
          message:
            "AI analysis of UK judgments is currently disabled pending confirmation of the applicable licence permissions. You can still access available case-law search information.",
        });
        return;
      }

      /**
       * UAE:
       * Automated judgment retrieval and analysis
       * are not enabled in the current implementation.
       */

      if (jurisdiction === "UAE") {
        res.status(403).json({
          success: false,
          error: "UAE_ANALYSIS_UNAVAILABLE",
          message:
            "Automated UAE judgment analysis is not currently available.",
        });
        return;
      }

      const userId = (req as AuthenticatedRequest).userId;

      if (!userId) {
        res.status(401).json({
          success: false,
          error: "Authentication required.",
        });
        return;
      }

      /**
       * AI usage is reserved only when the user
       * explicitly requests case analysis.
       *
       * Ordinary case-law searches should not
       * consume AI analysis credits.
       */

      const usage = await reserveAIUsage(
        userId,
        "research"
      );

      if (!usage.allowed) {
        res.status(429).json({
          success: false,
          error: "FREE_LIMIT_REACHED",
          message:
            "You have used your available free AI research attempts. Please try again when your allowance renews or check your plan.",
          remaining: 0,
        });
        return;
      }

      reservationId = usage.reservationId;

      const caseDetails = `
CASE TITLE: ${caseTitle || "Not provided"}

CITATION: ${citation || "Not provided"}

COURT: ${court || "Not provided"}

DECISION DATE: ${decisionDate || "Not provided"}

SOURCE URL: ${sourceUrl || "Not provided"}

JURISDICTION: ${jurisdiction}
`;

      const systemPrompt = `
You are LawVise, a professional legal case-law
analysis engine.

Your task is to analyse the supplied judgment text
carefully and accurately.

JURISDICTION:
${jurisdiction}

OUTPUT LANGUAGE:
${language}

ANALYSIS TYPE:
${analysisType}

INSTRUCTIONS:
${ANALYSIS_INSTRUCTIONS[analysisType]}

STRICT LEGAL ACCURACY RULES:

1. Base your analysis on the supplied judgment text.

2. Never invent facts, arguments, judicial observations,
   statutory provisions, case names or citations.

3. Clearly distinguish:
   - Facts recorded by the court.
   - Submissions made by the parties.
   - Issues framed or considered by the court.
   - Court reasoning.
   - Final decision.
   - Your own legal interpretation.

4. If information is missing, state:
   "Not identifiable from the supplied judgment text."

5. Do not claim that you independently verified
   the judgment or its citation.

6. Do not describe a judgment as binding, overruled,
   followed or distinguished unless the supplied
   material supports that conclusion.

7. Do not treat every observation as ratio decidendi.

8. Do not create statutory references or precedents
   merely to make the analysis appear complete.

9. If the supplied judgment is incomplete, mention
   that the analysis is limited by the available text.

10. Do not provide fabricated paragraph numbers
    or quotations.

11. Use professional legal language and clear headings.

12. Respond strictly in the selected language.

The supplied judgment text is the primary material.
Do not silently supplement it with invented information.
`;

      const userPrompt = `
Analyse the following selected judgment.

AVAILABLE CASE DETAILS:

${caseDetails}

REQUESTED ANALYSIS:

${analysisType}

JUDGMENT TEXT:

${judgmentText}
`;

      const analysis = await callAI(
        systemPrompt,
        userPrompt,
        jurisdiction
      );

      if (!analysis || !analysis.trim()) {
        throw new Error(
          "The AI returned an empty case analysis."
        );
      }

      await completeAIUsage(reservationId);

      res.status(200).json({
        success: true,

        analysis,

        result: analysis,

        caseDetails: {
          caseTitle: caseTitle || null,
          citation: citation || null,
          court: court || null,
          decisionDate: decisionDate || null,
          sourceUrl: sourceUrl || null,
          jurisdiction,
        },

        analysisType,

        language,

        analysisBasis:
          "Analysis based on the judgment text supplied with this request. Independent source verification has not been performed by this endpoint.",

        remaining: usage.remaining,

        isTester: usage.isTester,
      });

    } catch (err: unknown) {

      console.error(
        "Case analysis failed:",
        err
      );

      if (reservationId) {
        try {
          await refundAIUsage(reservationId);
        } catch (refundError) {
          console.error(
            "Failed to refund case analysis usage:",
            refundError
          );
        }
      }

      res.status(500).json({
        success: false,
        error: "CASE_ANALYSIS_FAILED",
        message:
          "Case analysis failed. Please try again.",
      });
    }
  }
);

export default router;
