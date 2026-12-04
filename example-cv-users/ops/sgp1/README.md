# SGP1 Owner RPC service

Place `owner-rpc.mjs`, `receiver-credentials.mjs` and the independently verified `owner-private-rpc.mjs` bundle together under `/opt/ecv/current/services/`. The unit runs the launcher with Node 24.22.1. Use the release bundle's locked Node dependencies. Install the approved system user for each instance, `ecv-pgrst`, `ecv.slice`, and `ecv-postgrest.service` before enabling an instance.

The unit runs only the named receiver. The launcher fixes the Supabase project, Auth issuer, origin, loopback port, and PostgREST socket. The socket directory is mounted read-only in the receiver. The service's runtime directory supplies five credentials through systemd.

| Credential | Expected contents |
| --- | --- |
| `settings` | JSON with `enabled: true` and `trustedFingerprint` set to the approved Worker client certificate's uppercase SHA-256 fingerprint in colon-separated byte form |
| `tls-ca` | Client CA certificate bundle for the approved peer |
| `tls-cert` | Server leaf and appropriate certificate chain with this instance's exact DNS subject alternative name |
| `tls-key` | Matching server private key |
| `publishable-key` | The project's Supabase publishable key |

The unit has no install target. Explicitly start an approved instance, for example `systemctl start ecv-owner-rpc@owner-setup.service`. Stop the same instance to withdraw that transport. Authorization, database activation, DNS, and Worker bindings have their own release steps.

The launcher includes setup, draft text and metadata, history, file catalog and references, B06 fixed-version metadata, AI admission, site release, and Owner PDF sharing. Uploads and visitor reads use their own credentials and startup contracts.

## R3 qualification service

Place `owner-qualification.mjs` and `receiver-credentials.mjs` in `/opt/ecv/current/services/`. Unpack the separately frozen qualification receiver under `services/qualification/` and install its locked Node dependencies there. Install the existing pinned PostgreSQL driver package and lock in `services/qualification/registrar/`. Use `ecv-owner-qualification.service` for this receiver.

In addition to the inbound receiver credentials above, this unit needs the following separate materials.

| Credential | Expected contents |
| --- | --- |
| `settings` | JSON with `enabled: true`, the inbound `trustedFingerprint`, the approved certificate-authenticated `registrarHost`, and explicit boolean `preparePrivateWorkspace` |
| `registrar-ca`, `registrar-cert`, `registrar-key` | Registrar trust chain and dedicated database client certificate and key |
| `signing-keys` | JSON array of key records with `id`, Unix-second `notBefore`, `signUntil`, `verifyUntil`, boolean `revoked` and `material`. Use the existing approved key IDs and windows. Active and verification-only material is a canonical 32-byte base64url value. Revoked records have null material. |

The original receiver validates the registrar's exact DNS SAN and uses the fixed database login identity. It refuses a password challenge. R3 must have the actual certificate-to-role mapping approved and verified before startup. Keep provisioning files in the per-unit protected temporary credential source. The service imports key material as non-extractable HMAC keys, selects the exact key ID, and needs a controlled restart to reload updated credentials.

## Outbox services

Place `outbox.mjs` in the services directory next to `receiver-credentials.mjs`. Unpack the two frozen source archives under `services/outbox-sender/` and `services/outbox-invalidation/`. Install the pinned PostgreSQL driver and lock under `services/outbox-driver/`. Install the unit and sender drop-in, and place `outbox.hosts` at `/etc/ecv/outbox.hosts`. The hosts map is visible to the sender instance alone.

Both instances read separate `settings`, `db-ca`, `db-password`, `tls-ca`, `tls-cert` and `tls-key` credentials. `settings` contains `enabled: true`, the approved `databaseHost` and the peer's SHA-256 leaf fingerprint under `peerFingerprint`. Provide each instance its own dedicated role's exact PostgreSQL password bytes. The sender uses its client key and pins the recipient's server leaf. The recipient uses its server key and pins the sender's client leaf.

Start the approved `ecv-outbox@invalidation.service` first and verify the loopback HAProxy endpoint on port 9460. The recipient listens on port 9456, bound to loopback. Start `ecv-outbox@sender.service` only after the recipient, HAProxy and the database dispatch gate are ready. Its systemd start requires the two units to be active. The scheduler waits 15 seconds between batches of up to five events, and reports batch outcomes without event identifiers.

Stop the sender before the recipient to leave time for any in-flight dispatch and receipt reconciliation. The sender stops discovering new events and awaits its current work. Stop or enable the database dispatch gate under its own release procedure.

## Visitor receivers

Place `visitor.mjs`, `visitor-query.mjs`, `pg-deadline.mjs` and `receiver-credentials.mjs` in the services directory. Unpack the verified public-media and PDF recipient archives under `services/visitor-media/` and `services/visitor-pdf/`. Install the existing pinned PostgreSQL driver package in `services/visitor-driver/`. The projection instance uses the projection module in the media archive and needs no Storage credentials.

Install `ecv-visitor@.service` and use the appropriate instance name. The projection and image units require the approved `ecv_owner_projection_login` database identity, with distinct per-unit files and mTLS certificates. The PDF unit uses `ecv_owner_pdf_recipient_login`. Each unit's `settings` supplies `enabled: true`, `databaseHost` and the approved mTLS client's `peerFingerprint`. Supply the unit's dedicated `db-ca`, `db-password`, `tls-ca`, `tls-cert` and `tls-key`. The receiver uses the fixed loopback port and a fresh read-only transaction with a database identity check for each RPC.

For media and PDF, install `visitor-storage.conf` as a drop-in for each corresponding instance and supply `storage-publishable-key` for the fixed Supabase project. Each needs its own separately approved `storage-provider.mjs` in its archive directory. That deployment module exports `createScopedStorageBindings({ credentialsDirectory })`, which supplies `leaseVersion` and `observe` for the existing fixed-version and native witness checks. The release package contains no provider for either unit. Both stay closed without their own approved provider. The launcher supplies the Storage transport and the receiver scopes its target to the fixed project.

The listener, database activation, Storage provider, Worker mTLS and public route each need their applicable approval. Stop the named instance to withdraw that visitor transport.

## Owner upload receiver

Place `owner-upload.mjs`, `upload-verifier.mjs`, `pg-deadline.mjs` and `receiver-credentials.mjs` in the services directory. Verify the Owner upload archive against its release manifest before unpacking it under `services/upload/`. Install its archived locked Node dependencies. Install the pinned PostgreSQL driver and lockfile under `services/upload-verifier-driver/`.

Install `ecv-owner-upload.service` for the dedicated `ecv-owner-file-upload` user. The unit's `settings` supplies `enabled: true`, the approved `databaseHost` and the approved Worker's mTLS `peerFingerprint`. It takes its own `tls-ca`, `tls-cert`, `tls-key` and `publishable-key`, plus `verifier-ca` and the dedicated verifier's exact `verifier-password`. The only verifier statement is the existing upload observation RPC. It runs under the fixed `ecv_owner_upload_verifier_login` identity in a READ COMMITTED transaction. The service waits for a commit before the original Owner can seal the upload.

The receiver requires a separately approved `services/upload/storage-provider.mjs`. It exports `createUploadStorageBindings({ credentialsDirectory })` with the existing `lease` and `observe` methods. Supply each provider credential through a dedicated unit with the applicable approval. The launcher supplies the existing fixed-project Storage transport. The release package contains no Hosted provider, so the receiver stays closed until the required provider is installed.

Start PostgREST first and verify the socket path, owner, group and access mode. After unit and provider approval, start `ecv-owner-upload.service` manually. Check that it is active and its own PID listens on `127.0.0.1:9449`. Verify the TLS chain and exact server SAN through the intended SNI route. An absent client certificate must fail TLS. A client signed by the CA with a different fingerprint must be denied at the request boundary. These checks leave upload state unchanged. Independently verify the Hosted create and readback witnesses with a separate approved business probe before enabling the upload gate and Worker binding.

Close admission and run `systemctl stop ecv-owner-upload.service` to withdraw its transport. The process closes its listener on SIGTERM and lets in-flight requests finish within the unit's 35-second stop timeout. Confirm port 9449 is gone and reconcile in-flight writes using their original request keys before restoring access.
