import type {LibraryBibliography,LibraryResource,ResourceLibrarySnapshot} from '../../shared/resource-library-api';

export function libraryPaperBibliography(snapshot:ResourceLibrarySnapshot,paperVersionId?:string):LibraryBibliography|undefined{
 return paperVersionId?snapshot.resources.find(r=>r.entity_type==='paper_version'&&r.entity_id===paperVersionId)?.bibliography:undefined;
}

/** Local filter text only. No content bodies, network lookups or inferred facts. */
export function libraryBibliographyText(resource:LibraryResource|undefined):string{
 const b=resource?.bibliography;if(!b)return resource?.title??'';
 return[resource?.title,...(Array.isArray(b.authors)?b.authors.filter(a=>typeof a==='string'):[]),b.year,b.venue,b.doi,b.citation_key].filter(v=>typeof v==='string'||typeof v==='number').join(' ');
}

export function libraryBibliographyLabel(b:LibraryBibliography|undefined,full=false):string{
 if(!b)return'';
 const authors=Array.isArray(b.authors)?b.authors.filter(a=>typeof a==='string'):[];
 const names=(full?authors:authors.slice(0,2)).join('、')+(!full&&authors.length>2?' 等':'');
 return[names,Number.isInteger(b.year)?b.year:null].filter(v=>v!==null&&v!=='').join(' · ');
}
