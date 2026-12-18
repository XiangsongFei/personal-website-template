'use client';
import {createContext,useContext,useSyncExternalStore,type ReactNode} from 'react';
import {hasAiNotice,hasSmartTranslation,watchAiPreferences} from '../../lib/ai/browser-preferences';

const AiAccount=createContext<string|undefined>(undefined);
const off=()=>false;
export function AiBrowserScope({account,children}:{account?:string;children:ReactNode}){
  return <AiAccount.Provider value={account}>{children}</AiAccount.Provider>;
}
export function useAiBrowserScope(){
  const account=useContext(AiAccount);
  const acknowledged=useSyncExternalStore(watchAiPreferences,()=>hasAiNotice(account),off);
  const automatic=useSyncExternalStore(watchAiPreferences,()=>hasSmartTranslation(account),off);
  return {account,acknowledged,automatic};
}
