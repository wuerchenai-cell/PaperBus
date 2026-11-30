import React from 'react';
import { createRoot } from 'react-dom/client';
import { NativeNoteHostApp } from './notes/NativeNoteHostApp';
import {ReadingErrorBoundary,RendererProblemNotice} from './recovery/ReadingErrorBoundary';
import './styles.css';
import './styles/tokens.css';
import './styles/base.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RendererProblemNotice surface="note"/>
    <ReadingErrorBoundary surface="note"><NativeNoteHostApp /></ReadingErrorBoundary>
  </React.StrictMode>
);
