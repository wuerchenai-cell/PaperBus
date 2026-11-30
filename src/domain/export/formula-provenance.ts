/** Derived export text only; it never upgrades recognition into source verification. */
export function formulaRecognitionNotice(node:{text?:string;attributes?:Record<string,string>}):string|null{
 const attrs=node.attributes;if(!attrs||attrs.recognition_verification!=='unreviewed')return null;
 return '图片识别公式 · 待核对 · 识别器：'+(attrs.recognizer||'未声明')+'；原图：'+(attrs.source_asset_id||'未声明')+'；SHA-256：'+(attrs.source_asset_sha256||'未声明')+'；对应公式（TeX'+((node.text?.length??0)>200?'节选':'')+'）：'+String(node.text??'').slice(0,200)+'。识别与人工校正均不代表已核验论文结论。';
}
