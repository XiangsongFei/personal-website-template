-- Private per-asset retention. Existing rows begin unclassified and closed.
ALTER TABLE cv_v41_files.assets
  ADD COLUMN ordinary_source text,
  ADD COLUMN ordinary_object_version uuid,
  ADD COLUMN ordinary_native_version uuid,
  ADD COLUMN ordinary_evidence_sha256 text,
  ADD CONSTRAINT ordinary_retention_shape CHECK (
    (ordinary_object_version IS NULL) = (ordinary_native_version IS NULL)
    AND CASE
      WHEN ordinary_source IS NULL THEN ordinary_native_version IS NULL AND ordinary_evidence_sha256 IS NULL
      WHEN ordinary_source='owner-upload' THEN ordinary_evidence_sha256 IS NULL
        AND ((native_version IS NULL) = (ordinary_native_version IS NULL))
      WHEN ordinary_source='reviewed-legacy' THEN ordinary_native_version IS NOT NULL
        AND ordinary_evidence_sha256 IS NOT NULL AND ordinary_evidence_sha256 ~ '^[a-f0-9]{64}$'
      ELSE false
    END
  );

-- The signed prepare flow may record a new upload's intent, never version grants or legacy evidence.
GRANT INSERT(ordinary_source) ON cv_v41_files.assets TO ecv_product_writer;

CREATE FUNCTION cv_v41_files.pin_upload_retention()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
  -- Only the existing seal's first ready transition can turn a new upload into
  -- ordinary material. A retry, pre-install pending row, or later version cannot opt in.
  IF OLD.ordinary_source='owner-upload' AND OLD.native_version IS NULL
     AND OLD.r2_claimed AND NEW.native_version IS NOT NULL THEN
    NEW.ordinary_native_version:=NEW.native_version;
    NEW.ordinary_object_version:=NEW.object_version;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION cv_v41_files.pin_upload_retention()
  FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request,ecv_product_api;
CREATE TRIGGER pin_upload_retention
  BEFORE UPDATE OF native_version ON cv_v41_files.assets
  FOR EACH ROW EXECUTE FUNCTION cv_v41_files.pin_upload_retention();

CREATE FUNCTION cv_v41_files.ordinary_asset(owner_uuid uuid,workspace_uuid uuid,asset_uuid uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT EXISTS(
    SELECT FROM cv_v41_files.assets a
    WHERE a.owner_id=owner_uuid AND a.site_id=workspace_uuid AND a.id=asset_uuid
      AND a.r2_claimed AND a.ready_at IS NOT NULL
      AND a.ordinary_source IN ('owner-upload','reviewed-legacy')
      AND a.ordinary_native_version=a.native_version AND a.ordinary_object_version=a.object_version
  );
$fn$;
ALTER FUNCTION cv_v41_files.ordinary_asset(uuid,uuid,uuid) OWNER TO ecv_product_writer;
REVOKE ALL ON FUNCTION cv_v41_files.ordinary_asset(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request,ecv_product_api;
