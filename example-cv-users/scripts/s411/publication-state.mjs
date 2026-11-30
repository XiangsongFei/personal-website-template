import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {uuid} from '../../lib/business/protocol.mjs';
import {publicationSections} from '../../lib/publication/transaction.ts';
import {introductionText} from '../../lib/editor/introduction-dto.ts';
import {emptyTextContent,textSections,validateTextContent} from '../../lib/editor/resume-text.ts';

const sha=value=>createHash('sha256').update(value).digest('hex');
const row=(id,position,fields)=>({id,position,...fields});
const localized=(zh,en)=>({zh,en});
const id=()=>crypto.randomUUID();

export function publicationFixtures(){
  const values=Object.fromEntries(textSections.map(section=>[section,emptyTextContent(section)]));
  const {profile,contact,links}=values;
  profile.translations.zh.name='甲站合成履历';
  profile.translations.en.name='Alice synthetic portfolio';
  profile.shared.avatarInitials='AC';
  contact.translations=localized({availability:'仅本人可见'},{availability:'Private availability'});
  contact.focus=[row(id(),0,{translations:localized({title:'研究项目',detail:'内部'}, {title:'Research project',detail:'Internal'})})];
  links.shared.email='private-alice@example.invalid';
  links.translations=localized({linkedInLabel:'私人职业资料'}, {linkedInLabel:'Private professional profile'});
  values['site-text'].navigation=localized({projects:'甲站案例'}, {projects:'Alice case studies'});
  values.education.entries=[row(id(),0,{category:null,translations:localized({title:'甲站培训'}, {title:'Alice education'})})];
  values.experience.entries=[row(id(),0,{translations:localized({title:'内部经验'}, {title:'Private experience'})})];
  values.projects.entries=[
    row(id(),0,{translations:localized({title:'第一项目'}, {title:'First private project'}),
      methods:localized([row(id(),0,{value:'调查'}),row(id(),1,{value:'回访'})],[row(id(),0,{value:'Interview'})])}),
    row(id(),1,{translations:localized({title:'第二项目'}, {title:'Second private project'}),methods:localized([],[])}),
  ];
  values.skills.entries=[row(id(),0,{translations:localized({title:'数据整理',items:'统计'}, {title:'Data preparation',items:'Statistics'})})];
  values.awards.entries=[row(id(),0,{translations:localized({name:'甲站奖项'}, {name:'Alice award'})})];
  return Object.fromEntries(textSections.map(section=>[section,validateTextContent(section,values[section])]));
}

export function observePublication(obs,siteId){
  assert.ok(uuid(siteId));
  return obs(`SELECT json_build_object('pointer',json_build_object(
    'revision',p.publication_revision,'snapshotId',p.snapshot_id),
    'snapshots',coalesce((SELECT json_agg(json_build_object(
      'id',x.snapshot_id,'basis',x.basis,'material',x.material,'approved',x.public_text,
      'digest',s.digest,'digestEncoding',s.digest_encoding,'legacyPayload',s.payload,
      'materialSha256',encode(sha256(convert_to(x.material::text,'UTF8')),'hex'))
      ORDER BY s.created_at,s.id)
      FROM site_private.s411_snapshot_text x JOIN site_data.published_snapshots s
        ON (s.site_id,s.id)=(x.site_id,x.snapshot_id)
      WHERE x.site_id=p.site_id),'[]'),
    'receipts',coalesce((SELECT json_agg(json_build_object('key',request_id,'digest',payload_digest,
      'result',result,'state',state,'operationId',id) ORDER BY created_at,id)
      FROM site_private.operation_requests WHERE site_id=p.site_id
      AND operation IN ('publish_site','unpublish_site')),'[]'),
    'events',coalesce((SELECT json_agg(json_build_object('revision',v.publication_revision,'snapshotId',v.snapshot_id,
      'state',v.state,'operationId',v.operation_id,'audited',a.operation_id IS NOT NULL)
      ORDER BY v.publication_revision)
      FROM site_private.publication_revisions v LEFT JOIN site_private.text_publication_audit a
        ON (a.site_id,a.operation_id,a.publication_revision)=(v.site_id,v.operation_id,v.publication_revision)
      WHERE v.site_id=p.site_id),'[]'),
    'outbox',coalesce((SELECT json_agg(to_jsonb(o) ORDER BY o.publication_revision)
      FROM site_private.publication_outbox o WHERE o.site_id=p.site_id),'[]'),
    'fileReferences',(SELECT count(*) FROM site_private.s49_file_revisions WHERE site_id=p.site_id))
    FROM site_data.site_publications p WHERE p.site_id='${siteId}';`);
}

export function verifyPublicationSnapshot(row,saved){
  assert.ok(uuid(row.id)&&/^[a-f0-9]{64}$/.test(row.materialSha256));
  assert.equal(row.digestEncoding,'js-json-stringify-v1');
  assert.deepEqual(Object.keys(row.basis).sort(),[...publicationSections].sort());
  assert.deepEqual(Object.keys(row.material.sections).sort(),[...textSections].sort());
  assert.equal(row.basis.introduction,saved.introduction.revision);
  const intro={schema_version:1,entries:saved.introduction.record?[saved.introduction.record]:[]};
  assert.deepEqual(row.material.introduction,intro);
  assert.deepEqual(row.legacyPayload,intro);
  const ordered={schema_version:1,entries:intro.entries.map(({id,position,translations})=>({
    id,position,translations:Object.fromEntries(['zh','en'].filter(key=>Object.hasOwn(translations,key))
      .map(key=>[key,translations[key]])),
  }))};
  assert.equal(row.digest,sha(JSON.stringify(ordered)));
  for(const section of textSections){
    const {revision,content}=saved.sections[section];
    assert.equal(row.basis[section],revision);
    assert.deepEqual(row.material.sections[section],{revision,content});
  }
  const {name:zh}=saved.sections.profile.content?.translations.zh??{};
  const {name:en}=saved.sections.profile.content?.translations.en??{};
  const introText=introductionText(saved.introduction);
  assert.deepEqual(row.approved,localized({name:zh??'',introduction:introText.zh},{name:en??'',introduction:introText.en}));
}

export function verifyDurableTimeline(state){
  assert.equal(state.events.length,state.pointer.revision);
  assert.equal(state.outbox.length,state.events.length);
  for(const [index,event] of state.events.entries()){
    const {state:kind,revision,snapshotId,operationId,audited}=event;
    assert.equal(revision,index+1);
    assert.equal(audited,true);
    assert.equal(state.receipts.find(receipt=>receipt.operationId===operationId)?.result.pointer.revision,revision);
    assert.deepEqual(state.receipts.find(receipt=>receipt.operationId===operationId)?.result.pointer,{revision,snapshotId});
    assert.equal(state.outbox[index].operation_id,operationId);
    assert.equal(state.outbox[index].publication_revision,revision);
    assert.equal(state.outbox[index].event_type,kind);
  }
}
