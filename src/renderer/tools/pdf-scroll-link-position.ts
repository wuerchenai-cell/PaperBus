import type {PdfLocalState} from '../../shared/workspace';
import {pdfLayoutMode,PDF_READING_PADDING,type PdfDocumentLayout} from './pdf-continuous';
import {spreadPageIndexes} from './pdf-geometry';

export function linkedReadingProgress(state:{page_index:number;pdf_page_offset?:number;scroll_top?:number},layout:PdfDocumentLayout):number|null{
 const page=layout.pages[state.page_index];
 if(!page||!Number.isFinite(page.height)||page.height<=0)return null;
 const offset=state.pdf_page_offset??state.scroll_top??0;
 if(!Number.isFinite(offset))return null;
 return Math.min(1,Math.max(0,(state.page_index+Math.max(0,Math.min(1,offset/page.height)))/layout.pages.length));
}
export function linkedReadingPosition(progress:number,layout:PdfDocumentLayout,state:PdfLocalState):Partial<PdfLocalState>|null{
 if(!Number.isFinite(progress)||progress<0||progress>1||!layout.pages.length)return null;
 const coordinate=progress*layout.pages.length;
 const index=Math.min(layout.pages.length-1,Math.floor(coordinate));
 const mode=pdfLayoutMode(state);
 const primary=spreadPageIndexes(index,layout.pages.length,mode==='spread'?'facing':'single',state.pdf_cover_separate!==false).primary;
 const page=layout.pages[primary];if(!page||!Number.isFinite(page.height)||page.height<=0)return null;
 const offset=Math.max(0,Math.min(1,coordinate-index))*page.height;
 return {page_index:primary,pdf_page_offset:offset,scroll_top:mode==='continuous'?PDF_READING_PADDING+page.top+offset:offset,selection:null,source_jump:null,source_highlight:null};
}
