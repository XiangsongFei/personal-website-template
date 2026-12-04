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

The launcher includes setup, draft text and metadata, history, file catalog and references, B06 fixed-version metadata, AI admission, site release, and Owner PDF sharing. Uploads, visitor reads and Outbox use their own credentials and startup contracts.

## R3 qualification service

Place `owner-qualification.mjs` and `receiver-credentials.mjs` in `/opt/ecv/current/services/`. Unpack the separately frozen qualification receiver under `services/qualification/` and install its locked Node dependencies there. Install the existing pinned PostgreSQL driver package and lock in `services/qualification/registrar/`. Use `ecv-owner-qualification.service` for this receiver.

In addition to the inbound receiver credentials above, this unit needs the following separate materials.

| Credential | Expected contents |
| --- | --- |
| `settings` | JSON with `enabled: true`, the inbound `trustedFingerprint`, the approved certificate-authenticated `registrarHost`, and explicit boolean `preparePrivateWorkspace` |
| `registrar-ca`, `registrar-cert`, `registrar-key` | Registrar trust chain and dedicated database client certificate and key |
| `signing-keys` | JSON array of key records with `id`, Unix-second `notBefore`, `signUntil`, `verifyUntil`, boolean `revoked` and `material`. Use the existing approved key IDs and windows. Active and verification-only material is a canonical 32-byte base64url value. Revoked records have null material. |

The original receiver validates the registrar's exact DNS SAN and uses the fixed database login identity. It refuses a password challenge. R3 must have the actual certificate-to-role mapping approved and verified before startup. Keep provisioning files in the per-unit protected temporary credential source. The service imports key material as non-extractable HMAC keys, selects the exact key ID, and needs a controlled restart to reload updated credentials.
