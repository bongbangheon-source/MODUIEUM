import type { AccessibilityAssessment, EvidenceStatus } from "./phase9-accessibility-data";

export type PlaceAccessibilityReply = {
  assessment:AccessibilityAssessment; evidenceStatus:EvidenceStatus; conflict:boolean;
  cloudStatus:string; confirmedCount:number; candidateCount:number; conflictingCount:number;
  facilityDetailStatus?:"api"|"empty"|"unavailable";
  records:{source:string;license?:string;sourceUrl?:string;updatedAt?:string|null;
    collectedAt?:string;features?:string[];assessment:AccessibilityAssessment; note:string}[];
};
