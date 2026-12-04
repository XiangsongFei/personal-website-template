# SGP1 Owner RPC service

Place `owner-rpc.mjs` and the independently verified `owner-private-rpc.mjs` bundle together under `/opt/ecv/current/services/`. The unit runs the launcher with Node 24.22.1. Use the release bundle's locked Node dependencies. Install the approved system user for each instance, `ecv-pgrst`, `ecv.slice`, and `ecv-postgrest.service` before enabling an instance.

The unit runs only the named receiver. The launcher fixes the Supabase project, Auth issuer, origin, loopback port, and PostgREST socket. The socket directory is mounted read-only in the receiver. The service's runtime directory supplies five credentials through systemd.

| Credential | Expected contents |
| --- | --- |
| `settings` | JSON with `enabled: true` and `trustedFingerprint` set to the approved Worker client certificate's uppercase SHA-256 fingerprint in colon-separated byte form |
| `tls-ca` | Client CA certificate bundle for the approved peer |
| `tls-cert` | Server leaf and appropriate certificate chain with this instance's exact DNS subject alternative name |
| `tls-key` | Matching server private key |
| `publishable-key` | The project's Supabase publishable key |

The unit has no install target. Explicitly start an approved instance, for example `systemctl start ecv-owner-rpc@owner-setup.service`. Stop the same instance to withdraw that transport. Authorization, database activation, DNS, and Worker bindings have their own release steps.

The launcher includes setup, draft text and metadata, history, file catalog and references, B06 fixed-version metadata, AI admission, site release, and Owner PDF sharing. Node services for R3 registration, uploads, visitor reads, and Outbox use their own credentials and startup contracts.
