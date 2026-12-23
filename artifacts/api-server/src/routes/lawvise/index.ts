import { Router } from "express";

import analyzeRouter from "./analyze";
import chatRouter from "./chat";
import draftRouter from "./draft";
import calculatorsRouter from "./calculators";
import documentsRouter from "./documents";
import casesRouter from "./cases";
import uploadRouter from "./upload";
import researchRouter from "./research";
import caseAnalysisRouter from "./case-analysis";
import foldersRouter from "./folders";
import settingsRouter from "./settings";
import notificationsRouter from "./notifications";
import matchRouter from "./match";
import dictateRouter from "./dictate";
import intakeRouter from "./intake";
import indiaLawsRouter from "./india-laws";
import globalCasesRouter from "./global-cases";

const router: Router = Router();

router.use(analyzeRouter);
router.use(chatRouter);
router.use(draftRouter);
router.use(calculatorsRouter);
router.use(documentsRouter);
router.use(casesRouter);
router.use(uploadRouter);
router.use(researchRouter);
router.use(caseAnalysisRouter);
router.use(foldersRouter);
router.use(settingsRouter);
router.use(notificationsRouter);
router.use(matchRouter);
router.use(dictateRouter);
router.use(intakeRouter);

// Indian legislation
router.use("/india", indiaLawsRouter);

// Global case-law research
router.use("/global-cases", globalCasesRouter);

export default router;
