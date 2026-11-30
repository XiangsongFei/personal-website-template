import {parseAiCommand,selectedAiInput,type AiCommand} from './contract.ts';
import {sha256} from '../business/protocol.mjs';

export async function aiFingerprint(command:AiCommand){
  const normalized=parseAiCommand(command);
  if(!normalized)throw Error('AI_COMMAND_INVALID');
  return sha256(new TextEncoder().encode(JSON.stringify(normalized.targetDigest?['s412-inline-1',normalized.binding,selectedAiInput(normalized),normalized.targetDigest]:
    ['s412-1',normalized.binding,selectedAiInput(normalized)])));
}
