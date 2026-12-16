/*
The row below was inserted only to prove:
- TERM_ID generation
- stable TERM_ID on update

H&P.HX is a retired non-LOINC-class test record from the supplied JSON and is not
part of the production LOINC import filter.

Run this ONCE before the first production terminology import.
Do not reset CARE.SEQ_DHA_TERM_CONCEPT; sequence gaps are normal.
*/

SELECT TERM_ID, SOURCE_SYSTEM, SOURCE_CONCEPT_ID, CONCEPT_NAME, VERSION_NO
FROM CARE.DHA_TERM_CONCEPT
WHERE TERM_ID = 100001
  AND SOURCE_SYSTEM = 'LOINC'
  AND SOURCE_CONCEPT_ID = 'H&P.HX';

DELETE FROM CARE.DHA_TERM_CONCEPT
WHERE TERM_ID = 100001
  AND SOURCE_SYSTEM = 'LOINC'
  AND SOURCE_CONCEPT_ID = 'H&P.HX';

COMMIT;

SELECT COUNT(*) AS TEST_ROW_REMAINING
FROM CARE.DHA_TERM_CONCEPT
WHERE TERM_ID = 100001
  AND SOURCE_SYSTEM = 'LOINC'
  AND SOURCE_CONCEPT_ID = 'H&P.HX';
