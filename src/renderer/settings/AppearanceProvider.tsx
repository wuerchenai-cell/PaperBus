import { createContext, useContext, useEffect, useMemo, useState, useCallback, useRef, type ReactNode } from 'react';
import {DEFAULT_PREFERENCES,validatePreferencesPatch,type Preferences,type PreferencesPatch} from '../../shared/preferences-api';
export {DEFAULT_PREFERENCES} from '../../shared/preferences-api';
export interface AppearanceContextValue { preferences: Preferences; resolvedTheme: 'light' | 'dark'; update: (patch: PreferencesPatch) => Promise<void>; persistence: 'session' | 'saved' | 'unavailable'; error: string | null;saving?:boolean }
const Context = createContext<AppearanceContextValue | null>(null);
export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<Preferences>({ ...DEFAULT_PREFERENCES });
  const [persistence,setPersistence]=useState<AppearanceContextValue['persistence']>('session'),[error,setError]=useState<string|null>(null);
  const [saving,setSaving]=useState(false);
  const sequence=useRef(0),mounted=useRef(true);
  // Keep every value not yet confirmed by the backend, including failed writes.
  const unconfirmed=useRef<PreferencesPatch>({});
  useEffect(()=>{
    mounted.current=true;let active=true;const initialSequence=sequence.current,api=window.paperbusPreferences;
    if(api)api.load().then(saved=>{if(active&&sequence.current===initialSequence){const {version,...patch}=saved;if(version!==1)throw Error('Invalid version');setPreferences({...DEFAULT_PREFERENCES,...validatePreferencesPatch(patch)});setPersistence('saved');setError(null)}}).catch(()=>{if(active&&sequence.current===initialSequence){setPersistence('unavailable');setError('外观设置未能读取，已使用默认值。')}});
    return()=>{active=false;mounted.current=false};
  },[]);
  const [systemDark, setSystemDark] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => { if (typeof matchMedia !== 'function') return; const query = matchMedia('(prefers-color-scheme: dark)'), changed = () => setSystemDark(query.matches); query.addEventListener('change', changed); return () => query.removeEventListener('change', changed) }, []);
  const resolvedTheme = preferences.theme === 'system' ? (systemDark ? 'dark' : 'light') : preferences.theme;
  useEffect(() => { const root = document.documentElement; root.dataset.pbTheme = resolvedTheme; root.style.setProperty('--pb-note-font-size', `${preferences.noteFontSize}px`); root.style.setProperty('--pb-note-line-height', String(preferences.noteLineHeight)); root.style.setProperty('--pb-note-max-width', `${preferences.noteMaxWidth}px`); const doc = preferences.documentTheme === 'follow' ? resolvedTheme : preferences.documentTheme; root.style.setProperty('--pb-document-bg', doc === 'dark' ? '#162235' : '#FFFFFF'); root.style.setProperty('--pb-document-text', doc === 'dark' ? '#F8FAFC' : '#0F172A') }, [preferences, resolvedTheme]);
  const update = useCallback(async (input: PreferencesPatch) => {
    let patch:PreferencesPatch;try{patch=validatePreferencesPatch(input)}catch{setError('设置值超出可用范围。');return}
    unconfirmed.current={...unconfirmed.current,...patch};
    const submitted={...unconfirmed.current};
    const request=++sequence.current;setPreferences(old=>({...old,...patch}));
    const api=window.paperbusPreferences;if(!api){setPersistence('session');setError(null);setSaving(false);return}
    setSaving(true);
    try{const saved=await api.update(submitted);if(mounted.current&&sequence.current===request){const {version,...values}=saved;if(version!==1)throw Error('Invalid version');setPreferences({...DEFAULT_PREFERENCES,...validatePreferencesPatch(values)});unconfirmed.current={};setPersistence('saved');setError(null)}}
    catch{if(mounted.current&&sequence.current===request){setPersistence('unavailable');setError('外观设置未保存；本次会话仍可继续使用。')}}
    finally{if(mounted.current&&sequence.current===request)setSaving(false)}
  }, []);
  const value = useMemo<AppearanceContextValue>(() => ({ preferences, resolvedTheme, update, persistence, error,saving }), [preferences, resolvedTheme, update,persistence,error,saving]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useAppearance() { const value = useContext(Context); if (!value) throw Error('AppearanceProvider is required'); return value }
