// 교사의 일괄 승인 대상 계산. 개별 원본 열람과 구분해 기록한다.
import {activeNumbers} from './core.mjs?v=3';
import {teacherReviewChoices,sameReviewData} from './teacher-review-choices.mjs?v=2';
export function planBulkTeacherActions(state,scope,mode){
 const rows=state.submissions.filter(s=>scope==='all'||s.classNo===Number(scope));
 const classes=new Map(state.classes.map(c=>[c.classNo,new Set(activeNumbers(c))]));
 const roster=new Map(state.roster.filter(r=>String(r.name||'').trim()).map(r=>[r.classNo+':'+r.number,r.name]));
 const counts=new Map();
 for(const s of rows){const k=s.classNo+':'+s.assignedNo;counts.set(k,(counts.get(k)||0)+1);}
 const targets=[],skipped={finalized:0,notReady:0,already:0,invalidAssignment:0,noChoice:0,teacherSaved:0,notReview:0};
 const excludedPending={finalized:0,notReady:0,invalidAssignment:0};
 for(const s of rows){
  if(s.finalized){skipped.finalized++;if(!s.identityConfirmed)excludedPending.finalized++;continue;}
  if(s.status!=='ready'||s.aiStatus==='AI 분석 중'){skipped.notReady++;if(!s.identityConfirmed)excludedPending.notReady++;continue;}
  const k=s.classNo+':'+s.assignedNo;
  if(!classes.get(s.classNo)?.has(s.assignedNo)||!roster.has(k)||counts.get(k)!==1){skipped.invalidAssignment++;if(!s.identityConfirmed)excludedPending.invalidAssignment++;continue;}
  if(mode==='identity'){
   if(s.identityConfirmed){skipped.already++;continue;}
   targets.push({row:s,name:roster.get(k),aiWarning:s.identityStatus==='AI 불일치'});
  }else{
   if(s.aiStatus!=='교사 확인 필요'){skipped.notReview++;continue;}
   if(s.reviewDecision){skipped.already++;continue;}
   if(s.teacherGrade){skipped.teacherSaved++;continue;}
   let choices;try{choices=teacherReviewChoices(s,state.rubric);}catch{choices=null;}
   if(!choices){skipped.noChoice++;continue;}
   targets.push({row:s,name:roster.get(k),choices});
  }
 }
 return {targets,skipped,excludedPending};
}
export function sameBulkTarget(before,after,mode){
 if(!after||after.status!=='ready'||after.finalized||after.aiStatus==='AI 분석 중')return false;
 const a=before.row;
 const common=['classNo','assignedNo','pdfPath','status','finalized'];
 if(common.some(k=>!sameReviewData(a[k]??null,after[k]??null)))return false;
 if(mode==='identity')return !after.identityConfirmed&&sameReviewData(a.identityStatus??null,after.identityStatus??null);
 return !after.teacherGrade&&!after.reviewDecision&&after.aiStatus==='교사 확인 필요'&&
  sameReviewData(a.aiCandidateGrade,after.aiCandidateGrade)&&sameReviewData(a.aiReviewReasons,after.aiReviewReasons)&&sameReviewData(a.aiChecks??null,after.aiChecks??null)&&sameReviewData(a.missingRoles??[],after.missingRoles??[]);
}
