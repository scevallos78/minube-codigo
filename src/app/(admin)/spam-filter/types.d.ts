import type { SpamBrand, SpamIntelligenceStatus } from "@/lib/spam/types";

/** Codes the settings API sends with an error, translated as `spamFilter.error.<code>`. */
export type SpamFilterErrorCode = "invalidInput" | "needsUpdate" | "spamhausUnreachable" | "spamhausRejected" | "abusechUnreachable" | "abusechRejected";

export type SpamFilterSettingsResponse = SpamIntelligenceStatus & { error?: string; code?: SpamFilterErrorCode };

export type SpamFilterUpdate = {
	spamhausDqsKey?: string | null;
	abuseChAuthKey?: string | null;
	domainAge?: boolean;
	brands?: SpamBrand[];
};

export type BrandLinesResult = { brands: SpamBrand[]; invalidLines: number[] };

export type SpamKeyField = "spamhausDqsKey" | "abuseChAuthKey";
