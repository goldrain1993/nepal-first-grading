import assert from 'node:assert/strict';
import {aiStatusDisplay,needsAiAttention,matchesAiStatusFilter} from '../docs/teacher-status.mjs';

const base={aiStatus:'교사 확인 필요',finalized:false,teacherGrade:{data:{level:'상'}},pointsSnapshot:{points:{total:100}}};
assert.equal(aiStatusDisplay(base),'교사 확인 필요');
assert.equal(aiStatusDisplay({...base,reviewDecision:{type:'positive'}}),'교사 평가 선택 완료');
assert.equal(aiStatusDisplay({...base,finalized:true}),'교사 확인 완료');
assert.equal(aiStatusDisplay({...base,finalized:true,teacherGrade:null}),'교사 확인 필요');
assert.equal(aiStatusDisplay({...base,finalized:false,reviewDecision:null}),'교사 확인 필요');
assert.equal(aiStatusDisplay({...base,aiStatus:'AI 완료',finalized:true}),'AI 완료');
assert.equal(aiStatusDisplay({...base,aiStatus:'AI 오류',finalized:false}),'AI 오류');
console.log('통과: 교사 확인 완료 표시 · 확정 취소 시 원상복구 · AI 상태 보존');

assert.equal(needsAiAttention(base),true);
assert.equal(needsAiAttention({...base,aiStatus:'AI 오류'}),true);
assert.equal(needsAiAttention({...base,aiStatus:'AI 완료'}),false);
assert.equal(needsAiAttention({...base,finalized:true}),false);
assert.equal(needsAiAttention({...base,reviewDecision:{type:'positive'}}),false);
assert.equal(needsAiAttention({...base,aiStatus:'AI 미실행'}),false);
assert.equal(needsAiAttention({}),false);
console.log('통과: AI 오류·교사 확인 필요 상태 필터');

const err={aiStatus:'AI 오류'}, done={aiStatus:'AI 완료'}, confirmed={...base,finalized:true}, selected={...base,reviewDecision:{type:'positive'}};
assert.equal(matchesAiStatusFilter(err,'error'),true);
assert.equal(matchesAiStatusFilter(base,'error'),false);
assert.equal(matchesAiStatusFilter(base,'review'),true);
assert.equal(matchesAiStatusFilter(err,'review'),false);
assert.equal(matchesAiStatusFilter(err,'attention'),true);
assert.equal(matchesAiStatusFilter(base,'attention'),true);
assert.equal(matchesAiStatusFilter(done,'attention'),false);
assert.equal(matchesAiStatusFilter(confirmed,'review'),false);
assert.equal(matchesAiStatusFilter(selected,'review'),false);
assert.equal(matchesAiStatusFilter(done,'all'),true);
assert.equal(matchesAiStatusFilter(confirmed,'all'),true);
assert.equal(matchesAiStatusFilter({},'all'),true);
assert.equal(matchesAiStatusFilter({},'error'),false);
console.log('통과: 전체·통합·AI 오류·교사 확인 필요 개별 필터');
