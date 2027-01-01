import { manual, compareJobs } from '../../lib/matching/self-compare.mjs';
export const example = () => ({
  action: 'compare-my-selected-jobs',
  authorizedFields: ['skills','years'],
  preferences: [{ field:'cities', only:'shanghai' }],
  jobs: [
    { source:'manual', conditions:[
      manual('required','skills',['python','sql']),
      manual('preferred','skills',['excel']),
      manual('optional','skills',['go']),
      manual('waived','skills',['java']),
      manual('offered','cities',['shanghai']),
    ] },
    { source:'manual', conditions:[
      manual('required','skills',['rust'],'en'),
      manual('required','years',[5],'en'),
      manual('offered','cities',['beijing'],'en'),
    ] },
  ],
});
export const card = () => ({ current: { roles:['analyst'], skills:['sql','excel'], years:2,
  cities:['beijing'], type:['full'] } });
if (import.meta.main) console.log(JSON.stringify(await compareJobs(example(), card), null, 2));
