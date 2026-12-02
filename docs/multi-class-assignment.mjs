import {activeNumbers} from './core.mjs?v=3';
import {recognizedStudentNumber} from './page-grouping.mjs?v=5';

export function eligibleStudents(classes,roster,selectedClassNos){
 const selected=new Set(selectedClassNos.map(Number));
 const valid=new Map(classes.filter(c=>selected.has(c.classNo))
  .map(c=>[c.classNo,new Set(activeNumbers(c))]));
 return roster.filter(s=>valid.get(s.classNo)?.has(s.number)&&String(s.name||'').trim())
  .sort((a,b)=>a.classNo-b.classNo||a.number-b.number);
}

export function suggestStudentAssignment(front,students){
 const id=String(front?.recognizedNo||'').trim();
 const name=String(front?.recognizedName||'').trim();
 const byNumber=id?students.filter(s=>recognizedStudentNumber(id,s.classNo)===s.number):[];
 const byName=name?students.filter(s=>s.name===name):[];
 // 동일한 번호가 여러 반에서 발생하면 이름으로도 한 명을 식별할 수 있을 때만 자동 선택.
 if(byNumber.length&&byName.length){
  const exact=byNumber.filter(s=>byName.some(t=>t.classNo===s.classNo&&t.number===s.number));
  return exact.length===1?{classNo:exact[0].classNo,number:exact[0].number}:null;
 }
 // 학번 전체가 명확하더라도 AI가 인식한 이름이 서로 다르면 반드시 교사가 대조한다.
 if(name&&byNumber.length&&!byName.length)return null;
 if(byNumber.length===1&&!name)return {classNo:byNumber[0].classNo,number:byNumber[0].number};
 if(!byNumber.length&&byName.length===1&&!id)return {classNo:byName[0].classNo,number:byName[0].number};
 return null;
}

export function checkMultiClassAssignments(groups,classes,roster,selectedClassNos,existing=[]){
 const selected=new Set(selectedClassNos.map(Number));
 const eligible=eligibleStudents(classes,roster,selectedClassNos);
 const validStudents=new Set(eligible.map(s=>s.classNo+':'+s.number));
 const used=new Set(),seen=[],blockers=[];
 for(let i=0;i<groups.length;i++){
  const g=groups[i],cls=Number(g.classNo),no=Number(g.number),key=cls+':'+no;
  if(!selected.has(cls)||!no){blockers.push((i+1)+'번째 학생의 반·번호 미지정');continue;}
  if(!validStudents.has(key)){blockers.push((i+1)+'번째 학생 '+cls+'반 '+no+'번 명단·번호 확인 필요');continue;}
  if(used.has(key)){blockers.push(cls+'반 '+no+'번 중복 배정');continue;}
  used.add(key);
  if(existing.some(s=>s.classNo===cls&&s.assignedNo===no)){
   blockers.push(cls+'반 '+no+'번은 이미 PDF 답안이 등록돼 있음');continue;
  }
  seen.push(key);
 }
 return {ready:groups.length>0&&blockers.length===0,blockers,assigned:seen};
}
