// DHA Kenya Patient Summary Radiology Codes ValueSet, v0.1.0 (2026-08-12).
// https://fhir.dha.go.ke/ig/kps/ValueSet-kps-radiology-codes-vs.html
// Reference list only: actual descriptions and Oracle matches are retrieved LIVE
// from the authenticated DHA terminology API. These are imaging study codes
// (LOINC) and NOT SHA intervention/claim line item codes.
export const KPS_RADIOLOGY_VALUESET_URL =
  "https://fhir.dha.go.ke/ig/kps/ValueSet-kps-radiology-codes-vs.html";

export const KPS_RADIOLOGY_CODES: ReadonlyArray<{ code: string; display: string }> = [
  { code: "41806-1", display: "CT Abdomen" },
  { code: "79103-8", display: "CT Abdomen W contrast IV" },
  { code: "36424-0", display: "CT Abdomen WO contrast" },
  { code: "36267-3", display: "CT Abdomen WO and W contrast IV" },
  { code: "24725-4", display: "CT Head" },
  { code: "24727-0", display: "CT Head W contrast IV" },
  { code: "30799-1", display: "CT Head WO contrast" },
  { code: "24726-2", display: "CT Head WO and W contrast IV" },
  { code: "24627-2", display: "CT Chest" },
  { code: "24628-0", display: "CT Chest W contrast IV" },
  { code: "29252-4", display: "CT Chest WO contrast" },
  { code: "36643-5", display: "XR Chest 2 Views" },
  { code: "24589-4", display: "MR Brain W contrast IV" },
  { code: "30657-1", display: "MR Brain WO contrast" },
  { code: "24799-9", display: "XR Abdomen AP" },
  { code: "24630-6", display: "US Chest" },
  { code: "24558-9", display: "US Abdomen" },
  { code: "24869-0", display: "US Pelvis" },
  { code: "11525-3", display: "US for pregnancy" },
  { code: "39904-8", display: "NM Bone Multiple area Views" },
  { code: "39627-5", display: "NM Bone Limited Views" },
  { code: "44138-6", display: "PT Brain" },
  { code: "44137-8", display: "PT Heart" },
  { code: "94678-0", display: "NM Liver and Biliary ducts and Gallbladder Views for patency" },
  { code: "35913-3", display: "CT Guidance for drainage and placement of drainage catheter of Abdomen" },
];

export const KPS_RADIOLOGY_CODE_SET: ReadonlySet<string> =
  new Set(KPS_RADIOLOGY_CODES.map(({ code }) => code));
