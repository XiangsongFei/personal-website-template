// Only server-side configuration. Retain the existing single digest format.
// A malformed list invalidates the entire pilot, including otherwise valid entries.
export function inFilePilot(config:unknown,subject:string){
 if(typeof config!=='string'||config.length>194||!/^[a-f0-9]{64}$/.test(subject))return false;
 const ids=config.split(',');
 if(ids.length>3||new Set(ids).size!==ids.length||!ids.every(id=>/^[a-f0-9]{64}$/.test(id)))return false;
 return ids.includes(subject);
}
