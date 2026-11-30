import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './styles/tokens.css';
import './styles/base.css';
import { AppearanceProvider } from './settings';
import { ComponentShowcase } from './ui/ComponentShowcase';
import {ReadingErrorBoundary,RendererProblemNotice} from './recovery/ReadingErrorBoundary';

const preview = new URLSearchParams(location.search).get('component-demo') === '1';
createRoot(document.getElementById('root')!).render(<React.StrictMode><RendererProblemNotice/><ReadingErrorBoundary surface="workbench"><AppearanceProvider>{preview ? <ComponentShowcase /> : <App />}</AppearanceProvider></ReadingErrorBoundary></React.StrictMode>);
