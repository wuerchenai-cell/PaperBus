/** The existing Date-backed timestamp contract, narrowed to complete RFC3339
 * calendar/zone syntax. No rewriting, timezone inference or date rollover.
 * Leap seconds remain unsupported by the existing JavaScript time model. */
export function isCanonicalTimestamp(value:unknown):value is string {
 if(typeof value!=='string'||value.length<20||value.length>40)return false;
 const m=/^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/.exec(value);
 if(!m)return false;
 const year=Number(m[1]),month=Number(m[2]),day=Number(m[3]),hour=Number(m[4]),minute=Number(m[5]),second=Number(m[6]);
 if(month<1||month>12||day<1||hour>23||minute>59||second>59)return false;
 const leap=year%4===0&&(year%100!==0||year%400===0),days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
 if(day>days[month-1])return false;
 const zone=m[7];if(zone.length>1&&(Number(zone.slice(1,3))>23||Number(zone.slice(4,6))>59))return false;
 return Number.isFinite(Date.parse(value));
}
