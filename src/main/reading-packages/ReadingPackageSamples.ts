import {bodyPlainText,type AstNode} from '../../domain/notes/NoteService';
import type {PackageContentSample} from '../../shared/reading-package-api';
import type {ReadReadingPackage} from './ReadingPackageArchive';
import type {PreparedReadingContents} from './ReadingPackageContents';

/** Short, inert excerpts of already prepared reading prose. They add no
 * canonical authority and retain the ordinary preview's source/CAS binding. */
export function readingPackageSamples(bundle:ReadReadingPackage,contents:PreparedReadingContents):PackageContentSample[] {
 const result:PackageContentSample[]=[];
 const rank={skim:0,comparison:1,deep:2,map:3,interactive_html:4,attachment:5};
 for(const artifact of [...bundle.manifest.artifacts].sort((a,b)=>rank[a.role]-rank[b.role])){
  const role=artifact.role,prepared=contents.artifacts.get(artifact.key);
  if(artifact.status!=='provided'||role!=='skim'&&role!=='deep'&&role!=='comparison'||prepared?.format!=='markdown')continue;
  const pieces:string[]=[];
  let length=0;
  for(const node of (prepared.body.root as unknown as AstNode).children??[]){
   const text=bodyPlainText({...prepared.body,root:node as unknown as Record<string,unknown>}).trim();
   if(!text)continue;
   pieces.push(text.slice(0,1201-length));length+=text.length+2;
   if(length>1200)break;
  }
  const text=pieces.join('\n\n');
  const locations=artifact.sources.slice(0,3).map(source=>{
   const paper=bundle.manifest.papers.find(item=>item.key===source.paperKey)!;
   const locator=source.locator;
   const position=locator.kind==='page'?'第 '+(locator.pageIndex+1)+' 页':
    locator.kind==='line'?'第 '+locator.from+'–'+locator.to+' 行':locator.section;
   return paper.title+' · '+position;
  });
  result.push({artifactKey:artifact.key,title:artifact.title,role,text:text.slice(0,1200),
   truncated:length>1200,locations});
  if(result.length===4)break;
 }
 return result;
}
