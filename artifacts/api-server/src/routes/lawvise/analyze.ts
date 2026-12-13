
import { Router, Request, Response } from 'express';
import { requireAuth, AuthenticatedRequest } from '../../middlewares/requireAuth';
import { AnalyzeDocumentBody } from '@workspace/api-zod';
import { callAI } from '../../lib/ai';
import {
reserveAIUsage,
completeAIUsage,
refundAIUsage,
} from '../../lib/aiUsage';

const router = Router();

const ANALYSIS_INSTRUCTIONS: Record<string, string> = {
summarize: "Provide a structured summary of the document. Identify its purpose, parties, important dates, obligations, rights and conclusions.",

clause_analysis: "Perform clause-by-clause analysis. Explain the purpose, legal effect, obligations and potential weaknesses of each important clause.",

risk_analysis: "Conduct a legal risk assessment. Identify liabilities, legal exposure, ambiguous provisions, enforcement difficulties and potential disputes. Classify risks as HIGH, MEDIUM or LOW and explain the reasons.",

key_points: "Extract the most important points from the document. Use clear headings and concise bullet points.",

legal_issues: "Identify the legal issues arising from the document. Explain the relevant questions of law, factual issues and potential legal consequences.",

relevant_sections: "Identify potentially applicable statutory provisions and legal principles. Mention the statute, section and jurisdiction only where reasonably identifiable. Do not invent statutory references.",

case_citations: "Identify legal principles and potentially relevant precedents. Only provide case names and citations when they can be reliably verified. Never invent judgments, citations or court decisions. Clearly identify anything requiring independent verification.",

full_analysis: `
Prepare a comprehensive legal document audit covering:

1. EXECUTIVE SUMMARY & DOCUMENT PURPOSE
2. PARTIES, RIGHTS AND OBLIGATIONS
3. CLAUSE-BY-CLAUSE ANALYSIS
4. CRITICAL RISK & LIABILITY CLAUSES
5. STATUTORY COMPLIANCE & GOVERNING LAW
6. ENFORCEMENT VULNERABILITIES
7. RECOMMENDED AMENDMENTS & PROTECTIVE COVENANTS
8. CONCLUSION
   `,
   };

router.post(
'/analyze',
requireAuth,
async (req: Request, res: Response): Promise<void> => {
let reservationId: string | undefined;

try {
  const parsed = AnalyzeDocumentBody.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid analysis request.',
      details: parsed.error.message,
    });
    return;
  }

  const {
    content,
    documentType,
    analysisType,
    jurisdiction,
    language,
  } = parsed.data;

  if (!content.trim()) {
    res.status(400).json({
      error: 'Please upload or provide document text before analysis.',
    });
    return;
  }

  const userId = (req as AuthenticatedRequest).userId;

  const usage = await reserveAIUsage(userId, 'document_analysis');

  if (!usage.allowed) {
    res.status(429).json({
      error: 'FREE_LIMIT_REACHED',
      message: 'You have used all 7 free document analysis attempts. Upgrade to continue.',
      remaining: 0,
    });
    return;
  }

  reservationId = usage.reservationId;

  const selectedJurisdiction = jurisdiction || 'India';
  const selectedLanguage = language || 'English';

  const systemPrompt = `

You are LawVise, a professional legal document analysis engine.

Your task is to analyse legal documents accurately and carefully.

IMPORTANT RULES:

1. Do not invent facts, clauses, statutory provisions, judgments or citations.
2. Distinguish information expressly stated in the document from legal interpretation.
3. Identify missing information and ambiguities.
4. Apply the selected jurisdiction: ${selectedJurisdiction}.
5. Respond strictly in ${selectedLanguage}.
6. Do not claim that a law or precedent has been independently verified unless an actual legal source has been consulted.
7. Where legal certainty is not possible, clearly state the limitation.

DOCUMENT TYPE:
${documentType || 'Legal Instrument'}

ANALYSIS TYPE:
${analysisType}

ANALYSIS INSTRUCTIONS:
${ANALYSIS_INSTRUCTIONS[analysisType]}

Use professional legal language, clear headings and structured explanations.
`;

  const userPrompt = `

Analyse the following document.

DOCUMENT TEXT:

${content}
`;

  const analysis = await callAI(
    systemPrompt,
    userPrompt,
    selectedJurisdiction
  );

  if (!analysis || !analysis.trim()) {
    throw new Error('The AI returned an empty analysis.');
  }

  await completeAIUsage(reservationId);

  res.status(200).json({
    success: true,
    analysis,
    result: analysis,
    analysisType,
    jurisdiction: selectedJurisdiction,
    remaining: usage.remaining,
    isTester: usage.isTester,
  });
} catch (err: unknown) {
  console.error('Document analysis failed:', err);

  try {
    await refundAIUsage(reservationId);
  } catch (refundError) {
    console.error('Failed to refund document analysis usage:', refundError);
  }

  res.status(500).json({
    error: 'Document analysis failed. Please try again.',
  });
}

}
);

export default router;
