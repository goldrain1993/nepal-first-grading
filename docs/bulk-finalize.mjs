import {activeNumbers,score} from './core.mjs?v=3';
import {teacherReviewChoices,sameReviewData} from './teacher-review-choices.mjs?v=2';

// 학급 전체 등록을 강제하지 않고, AI 채점이 끝난 미확정 학생만 대상으로 한다.
// 첫 장 신원 확인은 선택사항이며, 교사 검토가 필요한 AI 결과는 제외한다.
export function checkClassBulkFinalize(classNo,classes,roster,submissions,rubric){
 const n=Number(classNo);
 const group=classes.find(c=>c.classNo===n);
 const skipped={notReady:0,notAiComplete:0,needsReview:0,invalidGrade:0,unregistered:0};
 const empty={ready:false,classNo:n,students:0,submitted:0,confirmed:0,graded:0,finalized:0,
  pending:[],total:0,skipped,blockers:['학급을 선택하세요.'],signature:'[]'};
 if(!group)return empty;
 const enrolled=new Set(activeNumbers(group));
 const registered=new Set(roster.filter(s=>s.classNo===n&&String(s.name||'').trim())
  .map(s=>s.number));
 const source=submissions.filter(s=>s.classNo===n);
 const byNumber=new Map();
 for(const s of source)byNumber.set(s.assignedNo,(byNumber.get(s.assignedNo)||0)+1);
 const pending=[];
 const duplicateNumbers=new Set();
 for(const s of source){
  if(s.finalized)continue;
  if(s.status!=='ready'){skipped.notReady++;continue;}
  let reviewApproved=false;
  if(s.aiStatus==='교사 확인 필요'){
   const d=s.reviewDecision,stored=s.pointsSnapshot;
   if(d&&['positive','negative'].includes(d.type)&&s.teacherGrade&&stored?.rubric&&stored?.points){
    try{
     const choices=teacherReviewChoices(s,stored.rubric),picked=choices?.[d.type];
     reviewApproved=!!picked&&d.area===choices.area&&d.level===picked.level&&d.total===picked.points.total&&
      sameReviewData(s.teacherGrade,picked.grade)&&sameReviewData(stored.points,picked.points);
    }catch{}
   }
   if(!reviewApproved){skipped.needsReview++;continue;}
  }else if(Array.isArray(s.aiReviewReasons)&&s.aiReviewReasons.length){skipped.needsReview++;continue;}
  if(!reviewApproved&&(s.aiStatus!=='AI 완료'||!s.aiGrade)){skipped.notAiComplete++;continue;}
  if(!enrolled.has(s.assignedNo)||!registered.has(s.assignedNo)){
   skipped.unregistered++;continue;
  }
  if(byNumber.get(s.assignedNo)>1){duplicateNumbers.add(s.assignedNo);continue;}
  // 이미 저장한 교사 점수는 AI 제안보다 우선한다.
  const teacherSaved=!!s.teacherGrade;
  const grade=teacherSaved?s.teacherGrade:s.aiGrade;
  const scoringRubric=teacherSaved?(s.pointsSnapshot?.rubric||rubric):rubric;
  let points;
  try{points=score(grade,scoringRubric);}catch{points=null;}
  if(!points||!scoringRubric){skipped.invalidGrade++;continue;}
  const saved=s.pointsSnapshot?.points;
  if(teacherSaved&&saved&&['data','strategy','algorithm','total'].some(k=>saved[k]!==points[k])){
   skipped.invalidGrade++;continue;
  }
  const snapshot=teacherSaved&&saved?s.pointsSnapshot:{rubric:scoringRubric,points};
  pending.push({id:s.id,classNo:n,assignedNo:s.assignedNo,identityConfirmed:!!s.identityConfirmed,
   grade,pointsSnapshot:snapshot,needsGradeWrite:!teacherSaved||!saved,
   gradeSource:reviewApproved?'teacher_review_approved':teacherSaved?'teacher_saved':'ai_approved_bulk'});
 }
 const blockers=[];
 if(duplicateNumbers.size)blockers.push('학생 번호 중복 '+[...duplicateNumbers].sort((a,b)=>a-b).join(', ')+'번: 답안을 먼저 확인하세요.');
 const signature=JSON.stringify(pending.map(s=>[s.id,s.assignedNo,s.gradeSource,s.identityConfirmed,
  s.grade,s.pointsSnapshot]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
 return {ready:blockers.length===0&&pending.length>0,classNo:n,students:enrolled.size,
  submitted:source.length,confirmed:source.filter(s=>s.identityConfirmed).length,
  graded:source.filter(s=>!!s.teacherGrade).length,finalized:source.filter(s=>s.finalized).length,
  pending,total:pending.reduce((sum,s)=>sum+s.pointsSnapshot.points.total,0),skipped,blockers,signature};
}

export function checkScopeBulkFinalize(scope,classes,roster,submissions,rubric){
 if(scope!=='all')return checkClassBulkFinalize(Number(scope),classes,roster,submissions,rubric);
 const parts=classes.map(c=>checkClassBulkFinalize(c.classNo,classes,roster,submissions,rubric));
 const skipped={notReady:0,notAiComplete:0,needsReview:0,invalidGrade:0,unregistered:0};
 for(const p of parts)for(const key of Object.keys(skipped))skipped[key]+=p.skipped[key];
 const known=new Set(classes.map(c=>c.classNo));
 skipped.unregistered+=submissions.filter(s=>!s.finalized&&!known.has(s.classNo)).length;
 const pending=parts.flatMap(p=>p.pending.map(s=>({...s,classNo:p.classNo})));
 const blockers=parts.flatMap(p=>p.blockers.map(b=>p.classNo+'반: '+b));
 return {ready:!blockers.length&&pending.length>0,classNo:'all',pending,skipped,blockers,
 total:pending.reduce((n,s)=>n+s.pointsSnapshot.points.total,0),
 signature:JSON.stringify(parts.map(p=>[p.classNo,p.signature]).sort((a,b)=>a[0]-b[0]))};
}
