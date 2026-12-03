'use strict';
// 빈 답란·판독 가능한 일부 필기와 실제 원본 장애를 분리하고, 9개 근거를 검증한다.
const AREAS=['data','strategy','algorithm'];
const LEVELS=['상','중상','중','기초','미제출'];
const CRITERIA={
 data:['selection','cases','inference'],
 strategy:['thresholds','grounds','rule'],
 algorithm:['io','steps','test']
};
const STATUS=['충족','부분','미충족','판독불가'];
const STATES=['readable','partial','blank','illegible','source_unavailable'];
const LABELS={selection:'센서 선택·이유',cases:'홍수 O/X 사례',inference:'특징·반례·결론',thresholds:'위험 기준값',grounds:'사례·측정값 근거',rule:'경보 규칙·이유',io:'입력·처리·출력',steps:'알고리즘 절차',test:'TEST 결과'};
const MISSING_BY_AREA={data:['front','data-cont'],strategy:['strategy'],algorithm:['algorithm','test']};
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const str={type:'string'};
const checkSchema=object({status:{type:'string',enum:STATUS},page:{type:['integer','null']},observed:str,answer_state:{type:'string',enum:STATES}});
const GRADING_RESPONSE_FORMAT={type:'json_schema',json_schema:{name:'assessment_grading_v3',strict:true,schema:object({
 identity:object({number:str,name:str,confidence:{type:'string',enum:['높음','보통','낮음']}}),
 grades:object(Object.fromEntries(AREAS.map(a=>[a,object({level:{type:'string',enum:LEVELS},reason:str,checks:object(Object.fromEntries(CRITERIA[a].map(k=>[k,checkSchema])))})]))),
 summary:str,uncertain_fields:{type:'array',items:str},assigned_test_no:{type:['integer','null']},
 test_entries:{type:'array',items:object({sensor:str,value:str})}
})}};
function suggestedLevel(values){
 const full=values.filter(x=>x==='충족').length,partial=values.filter(x=>x==='부분').length;
 if(full===3)return '상';
 if(full===2||(full===1&&partial===2))return '중상';
 if(full===1||partial>=2)return '중';
 return '기초';
}
function auditGradingProposal(result,{pageCount=5,missingRoles=[]}={}){
 if(!result||typeof result!=='object'||!result.grades)throw Error('AI 채점 결과가 없습니다.');
 const grades={},checks={},reviewReasons=[];
 for(const area of AREAS){
  const g=result.grades[area];
  if(!g||!LEVELS.includes(g.level))throw Error(area+': 성취수준 형식 오류');
  checks[area]={};
  for(const key of CRITERIA[area]){
   const c=g.checks?.[key];
   if(!c||!STATUS.includes(c.status)||!STATES.includes(c.answer_state))throw Error(area+'/'+key+': 평가 요소 검증 결과가 없습니다.');
   const page=c.page===null?null:Number(c.page);
   const validPage=Number.isInteger(page)&&page>=1&&page<=pageCount;
   let status=c.status,observed=String(c.observed??'').trim();
   const answerState=c.answer_state;
   if(answerState==='source_unavailable'){
    status='판독불가';
    if(!observed)observed='원본 페이지 누락 또는 이미지 상태 문제로 해당 답란을 확인할 수 없음';
    reviewReasons.push(area+'/'+key+': 원본 누락 또는 스캔 상태 문제');
   }else{
    if(!validPage)throw Error(area+'/'+key+': 실제 답안 페이지 번호가 없습니다.');
    if(answerState==='blank'||answerState==='illegible'){
     status='미충족';
     if(!observed)observed=answerState==='blank'?'해당 문항의 답란에 학생 작성 답변 없음':'학생 필기는 있으나 유효한 답변 내용을 식별할 수 없음';
    }else if(answerState==='partial'){
     if(status==='충족'||status==='판독불가')status='부분';
     if(!observed)throw Error(area+'/'+key+': 확인된 일부 필기 근거가 없습니다.');
    }else{
     if(status==='판독불가')throw Error(area+'/'+key+': 판독 상태와 실제 답란 상태가 일치하지 않습니다.');
     if(!observed)throw Error(area+'/'+key+': 실제 필기 확인 근거가 없습니다.');
    }
   }
   checks[area][key]={status,page:validPage?page:null,observed:observed.slice(0,500),answerState};
  }
  const entries=Object.values(checks[area]),values=entries.map(x=>x.status);
  const missing=(Array.isArray(missingRoles)?missingRoles:[]).filter(r=>MISSING_BY_AREA[area].includes(r));
  if(missing.length)reviewReasons.push(area+': 원본 누락 단계 '+missing.join(', '));
  const technical=values.includes('판독불가')||missing.length>0;
  const noEvidence=values.every(x=>x==='미충족');
  const ceiling=suggestedLevel(values);
  let level=g.level;
  // 실제 제출된 답안의 빈칸은 가점하지 않되 영역별 기본 수준을 유지한다.
  // 원본 장애는 교사 확인 대상으로 남기며 미제출로 확정하지 않는다.
  if(noEvidence||level==='미제출')level=noEvidence?'기초':ceiling;
  if(!technical){
   if(LEVELS.indexOf(level)<LEVELS.indexOf(ceiling))level=ceiling;
   if(values.every(x=>x==='충족')&&['중','기초'].includes(level))level='상';
  }
  const evidence=CRITERIA[area].map(k=>LABELS[k]+': '+checks[area][k].status+' ('+checks[area][k].observed+')').join(' / ');
  const reason=String(g.reason??'').trim();
  let finalReason=reason.length>=20&&level===g.level&&!entries.some(c=>['blank','illegible','partial'].includes(c.answerState))?reason:evidence+' / 판정: '+level;
  if(noEvidence)finalReason=evidence+' / 유효한 충족 근거가 없어 제출 기본 수준을 적용함.';
  grades[area]={level,reason:finalReason.slice(0,1500)};
 }
 return {grades,checks,reviewReasons:[...new Set(reviewReasons)]};
}
module.exports={AREAS,LEVELS,CRITERIA,GRADING_RESPONSE_FORMAT,auditGradingProposal};
