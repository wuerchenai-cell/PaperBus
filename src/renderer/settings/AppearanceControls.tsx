import { useId } from 'react';
import type { ThemePreference } from '../../shared/preferences-api';
import { useAppearance } from './AppearanceProvider';
import './appearance.css';
export function AppearanceControls() { const id = useId(), { preferences, update, persistence } = useAppearance(); return <div className="pb-appearance-controls"><label htmlFor={id}>外观</label><select id={id} value={preferences.theme} onChange={e => void update({ theme: e.target.value as ThemePreference })}><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select>{persistence === 'session' && <span className="pb-session-hint" title="当前外观设置仅在本次会话生效">本次会话</span>}</div> }
