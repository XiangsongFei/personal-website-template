import { businessBinding } from '../../lib/business/binding.mjs';
import { loginContext } from '../../lib/business/identity.mjs';
import { deny } from '../../lib/business/protocol.mjs';
import { verifySecurityEnvelope } from '../../lib/business/r3-verifier.mjs';
import { publicationProject } from './target.mjs';

// The verifier holds its own authorization connection. Its caller gets the
// verified claims for a separate registrar connection, never the HMAC or key.
export function createS3AcceptanceProofVerifier({ enabled = false, binding, identity, lookupKey, authorize, clock } = {}) {
  const scope = businessBinding(binding);
  if (enabled !== true || scope?.project !== publicationProject ||
      scope.authIssuer !== 'https://' + publicationProject + '.supabase.co/auth/v1' ||
      typeof lookupKey !== 'function' || typeof authorize !== 'function') deny('NOT_CONFIGURED', 503);

  return async function verifyAndAuthorize(login, envelope) {
    const { handle, receipt } = login ?? {};
    if (loginContext(receipt).handle !== handle) deny('FRESH_PASSWORD_LOGIN_REQUIRED');
    const proof = await verifySecurityEnvelope('issue', handle, envelope, { binding, enabled, identity, lookupKey, clock });
    if (loginContext(receipt).handle !== handle) deny('FRESH_PASSWORD_LOGIN_REQUIRED');
    // Do not retry a lost write acknowledgement. Preserve the original Proof ID.
    try {
      if (await authorize(proof) === true) return proof;
    } catch { /* Registration stays closed until the exact durable authorization exists. */ }
    deny('PROOF_AUTHORIZATION_UNKNOWN', 503);
  };
}
