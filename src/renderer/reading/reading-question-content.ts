export type ReadingQuestionKind='term'|'formula'|'figure'|'sentence';

const bounded=(text:string,limit:number)=>{
 if(text.length<=limit)return text;let end=limit;if(/[\uD800-\uDBFF]/.test(text[end-1]))end--;
 return text.slice(0,end)+'\n（此处仅展示选区开头，完整选区见随附来源摘录。）';
};

/** Compose an editable local question, never an answer or a send action. The
 * actual source is the existing evidence anchor, not a reconstructed quote. */
export function buildReadingQuestion(kind:ReadingQuestionKind,phrase:string,concern=''):string{
 const target=bounded(phrase.trim()||'此处选中区域',1600),userConcern=bounded(concern.trim(),800);
 const boundary='材料边界：当前选区和随附页码/区域是本次实际提供的来源，没有提供全文、邻页或未选中的原图。若所需定义、前一步、图例或实验条件不在材料中，明确写“材料不足”并列出需补的具体内容；不要假称已经查看，也不要编造页码或作者结论。';
 let request:string;
 switch(kind){
  case 'term':request='请解释这处术语/符号在本篇的含义。先用直白语言说它表示什么，再对应原文符号/单位/适用范围，给一个清楚标为教学示意的具体例子。区分本篇定义与一般用法；第一次定义没有提供时说明，不能套用另一篇的同名符号。';break;
  case 'formula':request='请把公式再解释一步：先将符号与对象、维度和条件对应，再逐步列出从已给前一步到当前一步的运算及每步理由。明确哪些是原文，哪些是补充推导或额外假设；前一步没有提供时先列缺口。给一个有输入和计算过程的教学小例子，并说明失效条件，不能只重复公式或编造结果。';break;
  case 'figure':request='请结合所选区域与实际提供的图注解释图。先识别图的类型：有坐标时说清单位/图例/比较基线/实验条件；结构或流程图则解释对象、连接和每步实际变化。图中哪部分支持哪条结论？哪些因果解释仍需其他证据？看不清的标注不要猜，不用一条折线替代机制说明。';break;
  case 'sentence':request='请帮助读懂这句/这段话：\n1. 对照原句按意群分段，用直白中文转述，保留否定、比较和条件，别省掉限定词。\n2. 标出主干、指代对象、连接词与逻辑关系；作者在描述事实、提出假设、作比较还是给出条件？不能仅凭一个词就替作者补出因果。\n3. 将重要术语与本段中的对象对应；跨句指代或定义没有提供时点名说明材料不足。\n4. 对条件句区分必要/充分、适用范围与例外；区分原文明说与你的教学补充，若用小例子或类比则说明边界。\n5. 回到原句核对解释是否保留原意，提出一个让我用自己的话复述的小问题；不要假称我已经理解。';break;
  default:throw Error('UNKNOWN_READING_QUESTION_KIND');
 }
 return request+'\n\n本次关注的选区/线索：\n'+target+(userConcern?'\n\n我具体卡住的地方：\n'+userConcern:'')+'\n\n'+boundary;
}
