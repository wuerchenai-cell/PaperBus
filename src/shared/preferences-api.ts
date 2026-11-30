// Independent view preferences; never part of a note's VersionedBody/commit.
export type ThemePreference = 'system' | 'light' | 'dark';
export interface Preferences {
  version: 1;
  theme: ThemePreference;
  documentTheme: 'follow' | 'light' | 'dark';
  noteFontSize: number;
  noteLineHeight: number;
  noteMaxWidth: number;
  sidebarCollapsed: boolean;
  lastPaperId?: string;
  lastNoteId?: string;
}
export type PreferencesPatch = Partial<Omit<Preferences, 'version'>>;
export interface PreferencesApi { load(): Promise<Preferences>; update(patch: PreferencesPatch): Promise<Preferences> }
export const DEFAULT_PREFERENCES:Readonly<Preferences>=Object.freeze({version:1,theme:'system',documentTheme:'follow',noteFontSize:16,noteLineHeight:1.65,noteMaxWidth:760,sidebarCollapsed:false});
export function validatePreferencesPatch(value:unknown):PreferencesPatch {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid preferences');
  const out:Record<string,unknown>={};
  for(const [key,item]of Object.entries(value)){
    let valid=false;
    if(key==='theme')valid=['system','light','dark'].includes(item as string);
    else if(key==='documentTheme')valid=['follow','light','dark'].includes(item as string);
    else if(key==='noteFontSize')valid=typeof item==='number'&&Number.isFinite(item)&&item>=16&&item<=24;
    else if(key==='noteLineHeight')valid=typeof item==='number'&&Number.isFinite(item)&&item>=1.65&&item<=2;
    else if(key==='noteMaxWidth')valid=typeof item==='number'&&Number.isFinite(item)&&item>=680&&item<=860;
    else if(key==='sidebarCollapsed')valid=typeof item==='boolean';
    else if(key==='lastPaperId'||key==='lastNoteId')valid=typeof item==='string'&&item.length<=160&&/^[\w.-]*$/.test(item);
    if(!valid)throw new Error(`Invalid preference field: ${key}`);
    out[key]=item;
  }
  return out as PreferencesPatch;
}
declare global {interface Window {paperbusPreferences?:PreferencesApi}}
