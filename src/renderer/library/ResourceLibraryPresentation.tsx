import type {ReadingCatalogItem} from '../../shared/reading-package-api';
export const libraryRoleNames={original:'原文',skim:'粗读',deep:'细读',map:'概念图',interactive_html:'交互讲解',comparison:'比较',attachment:'附件'};
const paths={original:'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',skim:'M4 5h16v14H4z M7 9h10 M7 13h6 M16 12l3 2-3 2',deep:'M4 4h12v16H4z M7 8h6 M7 12h5 M17 13a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M19 18l3 3',map:'M3 9h6v6H3z M15 3h6v5h-6z M15 16h6v5h-6z M9 12h3 M12 5h3 M12 5v14h3',interactive_html:'M8 6l-5 6 5 6 M16 6l5 6-5 6 M14 3l-4 18',comparison:'M4 5h6v14H4z M14 5h6v14h-6z M12 3v18',attachment:'M8 13l6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l8-8'};
export function LibraryResourceIcon({role,note=false}:{role:ReadingCatalogItem['role'];note?:boolean}){
 return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={note?'M5 3h14v18H5z M8 7h8 M8 11h8 M8 15h5':paths[role]}/></svg>;
}
/** Short labels are a presentation only; requests keep canonical IDs and titles. */
export function libraryItemLabel(item:ReadingCatalogItem,siblings:readonly ReadingCatalogItem[],paperTitle:string){
 if(item.role==='attachment')return item.title;
 const role=libraryRoleNames[item.role];
 if(siblings.filter(i=>i.role===item.role).length===1)return role;
 let short=item.title.startsWith(paperTitle)?item.title.slice(paperTitle.length).replace(/^[\s·:：/—-]+/,''):item.title;
 if(short.startsWith(role))short=short.slice(role.length).replace(/^[\s·:：/—-]+/,'');
 // Keep the full title when it is the only distinction between versions.
 return role+' · '+(short||item.title);
}
