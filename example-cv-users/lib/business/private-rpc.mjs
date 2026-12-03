// Candidate endpoints for this one isolated project. No DNS, binding or listener is provisioned.
import {businessBinding} from './binding.mjs';
import { createInput, deny, exact, uuid, validateProof } from './protocol.mjs';

export function checkRpc(name, args, binding) {
  if (businessBinding(binding)?.rpcScope === 'owner-fixed-asset') {
    if (name !== 'owner_fixed_asset') deny('INVALID_INPUT', 400);
    exact(args, ['asset_key','expected_sha256']);
    if (!uuid(args.asset_key) || typeof args.expected_sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(args.expected_sha256)) deny('INVALID_INPUT', 400);
    return;
  }
  switch (name) {
    case 'get_my_site':
      exact(args, []);
      break;
    case 'create_site':
    case 'read_create_operation':
      exact(args, ['input']);
      createInput(args.input);
      break;
    case 'read_introduction':
      exact(args, ['target']);
      if (!uuid(args.target)) deny('INVALID_INPUT', 400);
      break;
    case 'apply_business_grant':
      exact(args, ['envelope']);
      exact(args.envelope, ['proof']);
      if(!businessBinding(binding))deny('NOT_CONFIGURED',503);
      validateProof(args.envelope.proof,binding.project);
      break;
    default:
      deny('INVALID_INPUT', 400);
  }
}
