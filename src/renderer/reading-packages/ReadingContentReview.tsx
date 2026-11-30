import type {PackagePreview} from '../../shared/reading-package-api';

const labels={skim:'粗读',deep:'细读',comparison:'比较'};
export function ReadingContentReview({preview}:{preview:PackagePreview}){
 return <section className="reading-content-review" aria-label="阅读内容核对">
  {!!preview.contentSamples?.length&&<details>
   <summary>先看阅读内容</summary>
   <p>以下为本包部分正文摘段，全文和图表可在入库后打开。</p>
   {preview.contentSamples.map(sample=><article key={sample.artifactKey}>
    <strong>{labels[sample.role]} · {sample.title}</strong>
    <p className="reading-content-sample">{sample.text||'这份成果暂无可显示的文字摘段。'}</p>
    {sample.truncated&&<small>摘段已截短</small>}
    <small>包内声明的来源，待核对</small>
    <ul>{sample.locations.map((location,index)=><li key={index}>{location}</li>)}</ul>
   </article>)}
  </details>}
  <details>
   <summary>讲解是否有帮助，可以核对这五点</summary>
   <ol>
    <li>能否说清论文要解决的问题，以及这段内容帮助理解什么？</li>
    <li>图里的对象、符号和单位，是否和原文对应？</li>
    <li>改变参数或走一步时，是否解释了变化及其原因？</li>
    <li>假设、适用条件和失败例子是否说清楚？</li>
    <li>关键解释能否找到原文位置，教学示意是否标明？</li>
   </ol>
   <p>可先导入再逐项阅读。需要补讲的地方，用原文摘录带出处交给 Agent。</p>
  </details>
 </section>;
}
