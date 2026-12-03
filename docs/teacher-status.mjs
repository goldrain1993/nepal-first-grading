// 화면 표시용 상태. AI 원본 상태를 지우지 않으므로 확정 취소 시 검토 필요가 다시 보인다.
export function aiStatusDisplay(s){
 if(s?.finalized&&s.teacherGrade&&s.pointsSnapshot&&s.aiStatus==='교사 확인 필요')
  return '교사 확인 완료';
 if(!s?.finalized&&s?.reviewDecision&&s.aiStatus==='교사 확인 필요')
  return '교사 평가 선택 완료';
 return s?.aiStatus||'AI 미실행';
}

// Use the effective displayed status, not the original AI status after teacher confirmation.
export function needsAiAttention(s){return ['AI 오류','교사 확인 필요'].includes(aiStatusDisplay(s));}

export function matchesAiStatusFilter(s,filter='all'){
 if(filter==='all')return true;
 if(filter==='attention')return needsAiAttention(s);
 if(filter==='error')return aiStatusDisplay(s)==='AI 오류';
 if(filter==='review')return aiStatusDisplay(s)==='교사 확인 필요';
 return false;
}
