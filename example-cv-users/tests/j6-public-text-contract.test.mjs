import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {exampleDraft} from '../lib/publication/model.ts';
import {projectJ6PublishedText} from '../scripts/j6/public-text-contract.mjs';

function fixture(){
  const saved=exampleDraft(1);
  const content=name=>saved.sections.find(row=>row.section===name).content;
  const entry=translations=>({id:randomUUID(),position:0,translations});
  const project={...entry({zh:{title:'公开项',href:'https://example.invalid/a'},en:{title:'Published project'}}),
    methods:{zh:[{id:randomUUID(),position:0,value:'中文方法'}],en:[{id:randomUUID(),position:0,value:'English method'}]}};
  content('projects').entries.push(project);
  content('education').entries.push({...entry({en:{program:'Public program'}}),category:null});
  content('experience').entries.push(entry({en:{organization:'Public employer'}}));
  content('skills').entries.push(entry({en:{title:'Public skill'}}));
  content('awards').entries.push(entry({en:{name:'Public award'}}));
  content('contact').focus.push(entry({en:{title:'Public focus'}}));
  content('links').shared.github='https://github.com/example';
  content('site-text').navigation.en={projects:'Published work'};
  return {saved,project,privateState:{owner:randomUUID(),storagePath:'private/storage/path',token:'synthetic-private-token'}};
}

test('J6 projection shapes all ten sections while excluding identifiers, private state and draft changes',()=>{
  const {saved,project,privateState}=fixture();
  const projected=projectJ6PublishedText({saved:{...saved,...privateState}});
  assert.deepEqual(Object.keys(projected).sort(),
    ['profile','introduction','education','experience','projects','skills','awards','contact','links','site-text'].sort());
  assert.deepEqual(projected.projects,[{translations:project.translations,methods:{zh:['中文方法'],en:['English method']}}]);
  assert.equal(projected.education[0].translations.en.program,'Public program');
  assert.equal(projected.experience[0].en.organization,'Public employer');
  assert.equal(projected.skills[0].en.title,'Public skill');
  assert.equal(projected.awards[0].en.name,'Public award');
  assert.equal(projected.contact.focus[0].en.title,'Public focus');
  assert.equal(projected.links.shared.github,'https://github.com/example');
  assert.equal(projected['site-text'].navigation.en.projects,'Published work');
  const json=JSON.stringify(projected);
  for(const value of [saved.siteId,project.id,project.methods.zh[0].id,...Object.values(privateState)])
    assert.equal(json.includes(value),false);
  project.translations.en.title='Unpublished draft';
  assert.equal(projected.projects[0].translations.en.title,'Published project');
});

test('J6 projection removes hidden section content and rejects incomplete or cross-site snapshots',()=>{
  const {saved}=fixture();
  const projected=projectJ6PublishedText({saved,hidden:['projects','introduction']});
  assert.equal(projected.projects,undefined);
  assert.equal(projected.introduction,undefined);
  assert.throws(()=>projectJ6PublishedText({saved,hidden:['profile']}),/J6_PUBLIC_HIDDEN_SECTIONS/);
  assert.throws(()=>projectJ6PublishedText({saved:{...saved,sections:saved.sections.slice(1)}}),/J6_PUBLIC_SNAPSHOT/);
  assert.throws(()=>projectJ6PublishedText({saved:{...saved,siteId:randomUUID()}}),/J6_PUBLIC_SNAPSHOT/);
});
