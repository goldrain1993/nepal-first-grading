import assert from 'node:assert/strict';
import {aiStatusDisplay} from '../docs/teacher-status.mjs';

const base={aiStatus:'교사 확인 필요',finalized:false,teacherGrade:{data:{level:'상'}},pointsSnapshot:{points:{total:100}}};
assert.equal(aiStatusDisplay(base),'교사 확인 필요');
assert.equal(aiStatusDisplay({...base,reviewDecision:{type:'positive'}}),'교사 평가 선택 완료');
assert.equal(aiStatusDisplay({...base,finalized:true}),'교사 확인 완료');
assert.equal(aiStatusDisplay({...base,finalized:true,teacherGrade:null}),'교사 확인 필요');
assert.equal(aiStatusDisplay({...base,finalized:false,reviewDecision:null}),'교사 확인 필요');
assert.equal(aiStatusDisplay({...base,aiStatus:'AI 완료',finalized:true}),'AI 완료');
assert.equal(aiStatusDisplay({...base,aiStatus:'AI 오류',finalized:false}),'AI 오류');
console.log('통과: 교사 확인 완료 표시 · 확정 취소 시 원상복구 · AI 상태 보존');
