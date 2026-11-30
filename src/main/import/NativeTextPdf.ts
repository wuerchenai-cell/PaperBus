import type {BrowserWindow} from 'electron';
import{plainTextHtml,type TextPrintInput}from'./TextDocumentAdapter';
import{printPrivateDocument}from'./PrivateDocumentPrinter';
export const renderPlainTextPdf=(input:TextPrintInput,owner?:BrowserWindow)=>printPrivateDocument(plainTextHtml(input),owner);
