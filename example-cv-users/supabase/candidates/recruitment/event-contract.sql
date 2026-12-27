-- PG 17.12, empty search path. Pin columns, timing, conditions and target
-- routine too. A trigger with the expected name alone is insufficient.
(SELECT count(*)=3 FROM pg_trigger t
 WHERE t.tgfoid=to_regprocedure('cv_recruit.retire_pending()')
 AND t.tgenabled='O' AND NOT t.tgisinternal
 AND (t.tgname,encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex')) IN (
 ('recruit_suspension','56c667f9e8670696f0cd6d1b65af7e7973cc1e967f4565f68ee925c17615530b'),
 ('recruit_access','6404ced5ab8f1196377715b2cd89871136d3d41843eaf442c0af53a3a50af63b'),
 ('recruit_identity','a9553d5b25bcb837c433456c98eaf7928962bd5a2a2085569c6b0f6b958c175d')))
