// Deterministic synthetic adapter for local service-binding verification only.
export function simulatedMaterials(){
  return {
    kind:'simulated',
    async generate({source,task,contract,revision}){
      return {task,contract,revision,conflicts:[],review:[],
        facts:source.map(s=>({source:s.id,span:s.text,field:'OTHER',kind:'BACKGROUND'})),
        nodes:source.map((_,i)=>({op:'ATOM',args:[i],n:0})),roots:source.map((_,i)=>i),
        draft:source.map(s=>({sources:[s.id],text:s.text}))};
    },
    async receipt(key){return {...key,state:'completed',final:true,amount:1,id:'sim-'+key.request};}
  };
}
