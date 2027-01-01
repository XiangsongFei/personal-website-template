'use client';
import {CompanyEditor,companyGroups} from './index';

export function VirtualPublisher({scope,room,panel}:{scope:string;room:{org:string;virtualPublisher?:boolean};panel:keyof typeof companyGroups}){
 if(!room.virtualPublisher)return null;
 return <section id="enterprise-publishing">
   <CompanyEditor workspaceNavigation org={room.org} scope={scope} writable virtual initialPanel={panel}/>
 </section>;
}
