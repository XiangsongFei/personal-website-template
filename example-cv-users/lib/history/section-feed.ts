import type {PrivateTextPage,PrivateTextRevision,PrivateTextSection} from './v41-client.ts';

export type FeedSection=PrivateTextSection|'all';
export type FeedRow=PrivateTextRevision & {section:PrivateTextSection};
// Missing means start at the newest revision; null means the stream is exhausted.
type Boundary={revision:number;time:number};
export type FeedCursor=Partial<Record<PrivateTextSection,Boundary|null>>;
export type FeedPage={items:FeedRow[];next:FeedCursor|null};
type ReadPage=(section:PrivateTextSection,before:number|null,signal:AbortSignal)=>Promise<PrivateTextPage>;
const PAGE=20;
const CONCURRENCY=3;

export async function readSectionFeed(sections:readonly PrivateTextSection[],cursor:FeedCursor,read:ReadPage,signal:AbortSignal,pageSize=PAGE):Promise<FeedPage>{
  if(!Number.isInteger(pageSize)||pageSize<1||pageSize>PAGE)throw new RangeError('SECTION_FEED_PAGE_SIZE');
  const available=sections.filter(section=>cursor[section]!==null);
  const streams:PrivateTextPage[]=[];
  // Bounded fan-out; all reads use the existing single-account, single-site API.
  for(let i=0;i<available.length;i+=CONCURRENCY){
    signal.throwIfAborted();
    streams.push(...await Promise.all(available.slice(i,i+CONCURRENCY).map(
      section=>read(section,cursor[section]?.revision??null,signal))));
  }
  signal.throwIfAborted();
  const merged:FeedRow[]=[];
  const combined=sections.length>1;
  for(const stream of streams){
    let ceiling=cursor[stream.section]?.time??Infinity;
    for(const entry of stream.items){
      const time=Date.parse(entry.savedAt);
      // A revision cursor can only support chronological merging if that stream is
      // ordered by time. Fail closed on observed disorder rather than skip rows.
      if(combined&&time>ceiling)throw new Error('SECTION_FEED_TIME_ORDER');
      ceiling=time;
      merged.push({...entry,section:stream.section});
    }
  }
  if(combined)merged.sort((a,b)=>Date.parse(b.savedAt)-Date.parse(a.savedAt)||
    sections.indexOf(a.section)-sections.indexOf(b.section)||b.revision-a.revision);
  const items=merged.slice(0,pageSize);
  const next:FeedCursor={...cursor};
  for(const stream of streams){
    const consumed=items.filter(item=>item.section===stream.section);
    const last=consumed.at(-1);
    if(stream.next===null&&consumed.length===stream.items.length)next[stream.section]=null;
    else if(last)next[stream.section]={revision:last.revision,time:Date.parse(last.savedAt)};
    else if(!cursor[stream.section]){
      const head=stream.items[0];
      // Pin an unconsumed stream too, so concurrent saves do not jump into
      // the next page ahead of items the reader has already seen.
      if(head&&head.revision<Number.MAX_SAFE_INTEGER)
        next[stream.section]={revision:head.revision+1,time:Date.parse(head.savedAt)};
    }
  }
  return {items,next:sections.some(section=>next[section]!==null)?next:null};
}

// Search across cursor windows without an unbounded fan-out. Any unconsumed
// matches stay in the cursor and are never dropped between result pages.
export type FilteredCursor={raw:FeedCursor|null;carry:FeedRow[]};
export type FilteredPage={items:FeedRow[];next:FilteredCursor|null};
export async function readFilteredFeed(
  cursor:FilteredCursor|undefined,read:(raw:FeedCursor)=>Promise<FeedPage>,
  accept:(row:FeedRow)=>boolean,signal:AbortSignal,pageSize:number,
):Promise<FilteredPage>{
  let raw=cursor?cursor.raw:{};
  const matches=[...(cursor?.carry??[])];
  for(let n=0;raw&&matches.length<pageSize&&n<4;n++){
    signal.throwIfAborted();
    const page=await read(raw);
    matches.push(...page.items.filter(accept));
    raw=page.next;
  }
  signal.throwIfAborted();
  const items=matches.slice(0,pageSize);
  const carry=matches.slice(pageSize);
  return {items,next:raw||carry.length?{raw,carry}:null};
}
