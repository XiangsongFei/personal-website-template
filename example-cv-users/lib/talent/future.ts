import type { Field, Hit, Values } from './model.ts';

// No implementations or transport. Only the isolated simulator reads S8 today.
export type Capability =
  | 'discover'
  | 'bookmark'
  | 'requestContact'
  | 'match'
  | 'agent'
  | 'billing'
  | 'attachments';
export const features: Readonly<Record<Capability, false>> = Object.freeze({
  discover: false,
  bookmark: false,
  requestContact: false,
  match: false,
  agent: false,
  billing: false,
  attachments: false,
});
export type Enterprise = {
  organizationId: string;
  hrId: string;
  verifiedUntil: number;
  scope: readonly Capability[];
};
export type Reference = Pick<Hit, 'id' | 'revision'>;
export interface Directory {
  current(principal: Enterprise, ref: Reference): Promise<Hit | null>;
  bookmark(principal: Enterprise, ref: Reference): Promise<void>;
  requestContact(
    principal: Enterprise,
    ref: Reference,
    jobId: string,
  ): Promise<'pending' | 'blocked'>;
  respond(requestId: string, decision: 'decline' | 'stop'): Promise<void>;
}
export type Job = {
  role: string;
  skills: readonly { taxonomy: string; code: string }[];
  locations: readonly string[];
  type: string;
};
export type MatchField = Extract<
  Field,
  'skills' | 'roles' | 'type' | 'languages' | 'cities'
>;
export type ProcessingConsent = Reference & {
  allowed: readonly MatchField[];
  expires: number;
  revoked: boolean;
};
export type MatchInput = {
  job: Job;
  fields: Pick<Values, MatchField>;
  consent: ProcessingConsent;
};
export type AgentCall = {
  operation: 'readProjection' | 'prepareContact';
  principal: Enterprise;
  target: Reference;
  humanApprovalId: string;
  auditId: string;
};
export type Usage = {
  organizationId: string;
  feature: Capability;
  plan: 'free' | 'paid';
  units: number;
  period: string;
};
export type AttachmentRef = {
  id: string;
  version: number;
  kind: 'pdf' | 'png';
};
export function mayProcess(hit: Hit, consent: ProcessingConsent, now: number) {
  return (
    features.match &&
    hit.id === consent.id &&
    hit.revision === consent.revision &&
    !consent.revoked &&
    consent.expires > now &&
    consent.allowed.length > 0 &&
    consent.allowed.every((k) => Object.hasOwn(hit.fields, k))
  );
}
