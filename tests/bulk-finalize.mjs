import assert from 'node:assert/strict';
import {checkClassBulkFinalize} from '../docs/bulk-finalize.mjs';
import {DEFAULT_RUBRIC,score} from '../docs/core.mjs';

const classes=[{classNo:1,startNo:1,endNo:3,missingNos:[]}];
const roster=[1,2,3].map(number=>({classNo:1,number,name:'학생'+number}));
const grade={
 data:{level:'상',reason:'답안과 기준 대조'},
 strategy:{level:'상',reason:'전략 확인'},
 algorithm:{level:'상',reason:'알고리즘 확인'}
};
const points=score(grade,DEFAULT_RUBRIC);
const submitted=[1,2,3].map(number=>({
 id:'s'+number,classNo:1,assignedNo:number,identityConfirmed:false,status:'ready',
 aiStatus:'AI 완료',aiGrade:grade,teacherGrade:null,pointsSnapshot:null,finalized:false
}));
const check=items=>checkClassBulkFinalize(1,classes,roster,items,DEFAULT_RUBRIC);
assert.equal(check(submitted).ready,true);
assert.equal(check(submitted).pending.length,3);
assert.equal(check(submitted).total,300);
assert.equal(check(submitted).pending[0].needsGradeWrite,true);
assert.equal(check(submitted).pending[0].identityConfirmed,false);

// 미업로드 학생과 첫 장 미확인은 다른 학생의 AI 완료 점수 일괄 확정을 막지 않는다.
assert.equal(check(submitted.slice(0,2)).ready,true);
assert.equal(check(submitted.map((s,i)=>({...s,identityConfirmed:i!==1}))).ready,true);
// AI 미완료 또는 '교사 확인 필요'는 선택 대상에서 빠진다.
const mixed=check(submitted.map((s,i)=>i===0?{...s,aiStatus:'교사 확인 필요'}:
 i===1?{...s,aiStatus:'AI 오류'}:s));
assert.equal(mixed.ready,true);
assert.equal(mixed.pending.length,1);
assert.equal(mixed.pending[0].id,'s3');
assert.equal(mixed.skipped.needsReview,1);
assert.equal(mixed.skipped.notAiComplete,1);
assert.equal(check(submitted.map(s=>({...s,aiStatus:'교사 확인 필요'}))).ready,false);

// 교사 저장 점수는 AI 점수로 덮어쓰지 않는다.
const lowGrade={...grade,algorithm:{level:'중',reason:'교사 검토 결과'}};
const saved=score(lowGrade,DEFAULT_RUBRIC);
const modified=check(submitted.map((s,i)=>i===0?
 {...s,teacherGrade:lowGrade,pointsSnapshot:{rubric:DEFAULT_RUBRIC,points:saved}}:s));
assert.equal(modified.pending[0].needsGradeWrite,false);
assert.equal(modified.pending[0].pointsSnapshot.points.total,saved.total);
assert.equal(modified.total,saved.total+200);

// 점수 스냅샷이 실제 교사 점수와 불일치하면 자동 확정하지 않는다.
const invalid=check(submitted.map((s,i)=>i===1?
 {...s,teacherGrade:grade,pointsSnapshot:{rubric:DEFAULT_RUBRIC,points:{...points,total:99}}}:s));
assert.equal(invalid.pending.length,2);
assert.equal(invalid.skipped.invalidGrade,1);
assert.equal(check(submitted.map(s=>({...s,finalized:true}))).ready,false);
assert.equal(check([...submitted,{...submitted[0],id:'duplicate'}]).ready,false);
const partialRoster={...classes[0],missingNos:[2]};
assert.equal(checkClassBulkFinalize(1,[partialRoster],[roster[0],roster[2]],
 [submitted[0],submitted[2]],DEFAULT_RUBRIC).ready,true);
console.log('통과: AI 완료만 일괄 확정 · 첫 장 확인 선택 · 검토 필요 제외 · 교사 점수 보호 · 중복 방지');
