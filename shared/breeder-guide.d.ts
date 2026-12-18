export declare const GUIDE_URL: string
export declare const GUIDE_PUBLISHED: string
export declare const GUIDE_UPDATED: string
export declare const GUIDE_META: { title: string; description: string; headline: string }
export declare const GUIDE_INTRO: string
export declare const GUIDE_REGISTERS: Array<{ state: string; number: string; register: string; url: string }>
export declare const GUIDE_SCAM_SIGNS: Array<[string, string]>
export declare const GUIDE_GOOD_BREEDER: Array<[string, string]>
export declare const GUIDE_STEPS: Array<[string, string]>
export declare const GUIDE_CHECKLIST: Array<[string, string]>
export declare const GUIDE_FAQ: Array<[string, string]>
export declare const GUIDE_REPORT_LINKS: Array<[string, string]>
export declare function breederGuideJsonLd(): Array<Record<string, unknown>>
export declare function breederGuideStaticHtml(): string
