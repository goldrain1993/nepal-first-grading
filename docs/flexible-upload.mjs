import {doc,writeBatch,updateDoc,deleteDoc,serverTimestamp} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import {ref,uploadBytes,deleteObject} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js';
import {httpsCallable} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-functions.js';
import {activeNumbers,escapeHtml as esc} from './core.mjs?v=2';
import {PAGE_ROLES,ROLE_NAMES,inferPageRole,applyVisualPageResult,groupPages,recognizedStudentNumber,includedPages} from './page-grouping.mjs?v=5';
import {readUploadDraft,storeUploadFiles,storeUploadProgress,clearUploadDraft} from './upload-draft.mjs';
import {eligibleStudents,suggestStudentAssignment,checkMultiClassAssignments} from './multi-class-assignment.mjs?v=1';

let session=null;
let selectedFiles=[],selectedClassNos=[],ownerId='',aiServerReady=false;
let draftConfirmed=false,draftLoaded=false,draftAutoVision=true,draftQueue=Promise.resolve();
const el=id=>document.getElementById(id);
const label=(v)=>String(v??'—');
const roleOptions=(selected)=>[['unknown','미판별 / 재검토'],...PAGE_ROLES.map(k=>[k,ROLE_NAMES[k]])].map(([key,n])=>'<option value="'+key+'"'+(key===selected?' selected':'')+'>'+esc(n)+'</option>').join('');
async function thumbnail(p,scale=0.36){
 const page=await p.view.getPage(p.pageNo);
 const maxWidth=scale>1.3?1500:scale>0.7?1050:550;
 const vp=page.getViewport({scale:Math.min(scale,maxWidth/page.getViewport({scale:1}).width)});
 const canvas=document.createElement('canvas');
 canvas.width=Math.max(1,Math.round(vp.width));canvas.height=Math.max(1,Math.round(vp.height));
 await page.render({canvasContext:canvas.getContext('2d'),canvas,viewport:vp}).promise;
 const image=canvas.toDataURL('image/jpeg',0.72);
 canvas.width=canvas.height=1;
 return image;
}
export function renderFlexibleUpload(ctx){
 const {main,heading,state,ui,toast,ask,nav,safe}=ctx;
 const userId=ctx.userId||'';
 if(ownerId!==userId){
  session=null;selectedFiles=[];selectedClassNos=[];aiServerReady=false;
  draftConfirmed=false;draftLoaded=false;draftAutoVision=true;draftQueue=Promise.resolve();ownerId=userId;
 }
 if(!state.classes.length){
   main(heading('UPLOAD ANSWERS','PDF 업로드','먼저 학급을 설정하세요.')+'<div class="panel"><button class="btn primary" id="goSettings">학급 설정</button></div>');
   el('goSettings').onclick=()=>nav('settings');return;
 }
 // 한 반 또는 여러 반을 동시에 고른다. 학생별 학급·번호는 저장 전 다시 확인한다.
 const choose=state.classes.map(c=>
  '<label class="fu-class-choice"><input type="checkbox" class="fu-class-check" value="'+c.classNo+'"'+
  (selectedClassNos.includes(c.classNo)?' checked':'')+'> '+c.classNo+'반</label>').join('');
 main(heading('UPLOAD ANSWERS','답안 PDF 업로드','학생별 1~5장 · 다음 학생 첫 장에서 분리 · STEP별 페이지 자동/수동 정렬')+
 '<div class="panel"><div class="panel-head"><h2>01. 업로드 대상 학생</h2></div>'+
 '<div class="field"><label>업로드할 학급 선택 (복수 선택 가능)</label><div id="fuClassChoices" class="fu-class-choices" role="group" aria-label="업로드 대상 학급">'+choose+'</div></div>'+
 '<p class="help-text" id="fuExpected"></p><div class="panel-head"><h2>02. PDF 파일 선택</h2></div>'+
 '<div id="fuDropzone" class="pdf-dropzone" role="button" tabindex="0" aria-label="PDF 파일 여러 개 끌어놓기 또는 클릭해서 추가">'+
 '<strong>⇩ PDF 파일을 여기로 끌어다 놓으세요</strong><span>선택한 여러 반의 PDF를 한꺼번에 추가할 수 있습니다. 파일 순서를 확인하세요.</span></div>'+
 '<div class="pdf-file-picker"><input class="control" type="file" id="fuFiles" accept=".pdf,application/pdf" multiple aria-label="PDF 여러 개 선택"></div>'+
 '<div id="fuFileList" class="pdf-file-list" aria-live="polite"></div>'+
 '<p class="help-text">한 반 또는 여러 반의 PDF를 동시에 분석합니다. 학생별 첫 장에서 학급·번호를 인식하고, 애매하면 아래에서 교사가 반과 번호를 지정합니다. 학생당 1~5장입니다.</p>'+ 
 '<label class="pdf-auto-vision"><input type="checkbox" id="fuAutoVision" checked> <span><strong>스캔본의 인쇄 제목·문항·페이지 모양까지 AI가 자동 판별</strong><small>PDF 분석 후 AI 실행 전 개인정보 외부 전송·비용에 관한 확인창이 나타납니다. 동의하지 않으면 AI는 호출되지 않습니다.</small></span></label>'+
 '<div class="sub-actions"><button class="btn secondary" id="fuDiagnose">AI 서버 연결 점검 (PDF 미전송)</button>'+
 '<button class="btn primary" id="fuInspect">PDF 장별 분석 시작</button>'+
 '<button class="btn secondary" id="fuAiScan" disabled>↻ AI로 미판별 페이지 다시 분석</button>'+ 
 '<button class="btn secondary" id="fuStopAi" disabled hidden>AI 페이지 판별 중단</button></div>'+
 '<p id="fuDiagnosticStatus" class="help-text" role="status">먼저 AI 서버 연결을 점검하세요. PDF 이미지와 학생정보는 전송하지 않습니다.</p>'+
 '<p id="fuStatus" class="help-text" role="status"></p>'+
 '<p id="fuDraftStatus" class="help-text" role="status">선택한 PDF와 판별 작업은 이 브라우저에 임시 저장됩니다. 공용 PC라면 작업 후 임시 자료를 삭제하세요.</p>'+
 '<button type="button" class="btn secondary" id="fuDeleteDraft">임시 업로드 작업 삭제</button></div>'+
 '<div class="panel" id="fuReview" hidden><div class="panel-head"><h2>03. AI 페이지 판별·학생별 분리 확인</h2></div>'+ 
 '<div id="fuAiProgress" class="pdf-ai-progress" role="status" aria-live="polite">'+
 '<div class="pdf-ai-progress-head"><strong id="fuAiProgressTitle">AI 분석 전</strong><span id="fuAiProgressCount">0/0쪽</span></div>'+
 '<progress id="fuAiProgressBar" max="100" value="0"></progress>'+
 '<div id="fuAiProgressDetail" class="pdf-ai-progress-detail">스캔 PDF는 AI가 인쇄 문항과 레이아웃으로 STEP을 판별합니다.</div>'+
 '<button type="button" class="btn secondary" id="fuRetryVisual" disabled>남은 미판별 페이지 AI 분석 계속</button>'+
 '</div>'+
 '<p class="thin-note">인쇄된 STEP 제목·문항 및 페이지 구조로 AI가 구분합니다. <strong>높음: 자동 분류 / 보통: 확인 권장 / 낮음: 판별 필요</strong>. 불필요한 페이지는 원본 페이지 번호 아래의 [페이지 삭제]로 빼고, [복원]으로 되돌릴 수 있습니다. 원본 PDF는 변경되지 않습니다.</p>'+ 
 '<label class="mini-check pdf-review-toggle"><input type="checkbox" id="fuOnlyNeedsReview"> 판별 필요·보통 신뢰도 페이지만 보기</label>'+
 '<div class="table-wrap"><table class="small-table flexible-page-table"><thead><tr><th>원본 페이지</th><th>미리보기</th><th>새 학생 시작</th><th>STEP 구분</th><th>판독 메모</th></tr></thead><tbody id="fuPageRows"></tbody></table></div>'+
 '<div class="notice" id="fuGroupSummary"></div>'+
 '<label class="identity-check"><input id="fuConfirm" type="checkbox"> 원본 첫 장의 학번·이름과 학생별 페이지 범위·정렬 결과를 확인했습니다. 업로드 후 채점 화면에서도 첫 장을 다시 확인하겠습니다.</label>'+
 '<p class="help-text">이 단계에서는 학생별 PDF만 저장합니다. AI 채점은 저장 완료 후 [채점 현황]에서 별도로 실행합니다.</p>'+ 
 '<p class="notice warn" id="fuUploadBlockReason" role="status">학생별 PDF 판독과 번호 확인을 완료하면 저장할 수 있습니다.</p>'+ 
 '<div class="sub-actions"><button type="button" class="btn secondary" id="fuJumpIssue" hidden>미확인 학생 번호 확인하기</button>'+ 
 '<button class="btn primary" id="fuUpload" disabled>확인한 페이지 구성으로 PDF 저장</button></div></div>');
 const chosenClasses=()=>state.classes.filter(c=>selectedClassNos.includes(c.classNo));
 const updateExpected=(resetForClassChange=false)=>{
  const classes=chosenClasses();
  el('fuInspect').disabled=!classes.length;
  const count=eligibleStudents(state.classes,state.roster,selectedClassNos).length;
  el('fuExpected').textContent=classes.length
   ?'선택된 학급: '+classes.map(c=>c.classNo+'반').join(', ')+' · 등록 학생 '+count+'명 · 실제 제출한 학생만 PDF로 저장'
   :'업로드할 학급을 하나 이상 선택하세요.';
  if(resetForClassChange)resetReview();
  else if(session){el('fuConfirm').checked=draftConfirmed;checkGroups();}
 };
 el('fuClassChoices').querySelectorAll('.fu-class-check').forEach(input=>input.onchange=()=>{
  if(analysisBusy||visualBusy){input.checked=!input.checked;return;}
  selectedClassNos=[...el('fuClassChoices').querySelectorAll('.fu-class-check:checked')]
   .map(x=>Number(x.value)).sort((a,b)=>a-b);
  if(selectedClassNos.length)ui.classNo=selectedClassNos[0];
  updateExpected(true);persistProgress();
 });
 const report=s=>{if(el('fuStatus'))el('fuStatus').textContent=s};
 let analysisBusy=false,visualBusy=false,visualCancel=false;
 const lockClassChoices=locked=>el('fuClassChoices')?.querySelectorAll('.fu-class-check').forEach(x=>x.disabled=!!locked);
 const resetReview=()=>{
  session=null;draftConfirmed=false;
  el('fuReview').hidden=true;
  el('fuAiScan').disabled=true;
  el('fuUpload').disabled=true;
  el('fuConfirm').checked=false;
 };

 // Browser-local teacher draft: original files once, results separately (no server upload yet).
 function enqueueDraft(work){
  if(!userId)return;
  draftQueue=draftQueue.catch(()=>{}).then(work);
  draftQueue.catch(e=>{
   console.warn('임시 PDF 저장 실패',e);
   if(el('fuDraftStatus'))el('fuDraftStatus').textContent='임시 저장 실패: 브라우저 저장 공간·권한을 확인하세요. 현재 탭에서 메뉴 이동 시에는 유지됩니다.';
  });
 }
 function progressSnapshot(){
  return {classNos:[...selectedClassNos],confirmed:draftConfirmed,
   autoVision:draftAutoVision,
   pages:session?.pages.map(p=>({
    fileIndex:selectedFiles.indexOf(p.file),pageNo:p.pageNo,role:p.role,start:p.start,excluded:p.excluded===true,
    needsVisual:p.needsVisual,visualChecked:p.visualChecked,manualEdited:p.manualEdited,
    confidence:p.confidence,detected:p.detected,aiRole:p.aiRole||'',
    recognizedNo:p.recognizedNo||'',recognizedName:p.recognizedName||''
   }))||null,assignByStart:session?.assignByStart||{},assignClassByStart:session?.assignClassByStart||{},manualByStart:session?.manualByStart||{}};
 }
 function persistProgress(){
  const snapshot=progressSnapshot();
  enqueueDraft(()=>storeUploadProgress(userId,snapshot));
 }
 function persistFiles(){
  const files=[...selectedFiles],snapshot=progressSnapshot();
  enqueueDraft(async()=>{await storeUploadFiles(userId,files);await storeUploadProgress(userId,snapshot);});
 }
 async function recoverBrowserDraft(){
  if(!userId||draftLoaded)return;
  draftLoaded=true;
  const originalClasses=JSON.stringify(selectedClassNos);
  if(el('fuDraftStatus'))el('fuDraftStatus').textContent='이전에 임시 저장한 PDF 작업을 확인하는 중입니다…';
  try{
   const draft=await readUploadDraft(userId);
   if(selectedFiles.length||session||JSON.stringify(selectedClassNos)!==originalClasses)return;
   if(!draft.files.length){
    if(el('fuDraftStatus'))el('fuDraftStatus').textContent='선택한 PDF와 판별 결과는 이 브라우저에 임시 저장됩니다. 공용 PC에서는 작업 완료 후 삭제하세요.';
    return;
   }
   selectedFiles=draft.files;
   const progress=draft.progress||{};
   const savedClasses=Array.isArray(progress.classNos)?progress.classNos:(progress.classNo?[progress.classNo]:[]);
   selectedClassNos=[...new Set(savedClasses.map(Number))]
    .filter(n=>state.classes.some(c=>c.classNo===n)).sort((a,b)=>a-b);
   draftConfirmed=!!progress.confirmed;
   draftAutoVision=progress.autoVision!==false;
   if(progress.pages?.length){
    const resources=[];
    for(const file of selectedFiles){
     const bytes=new Uint8Array(await file.arrayBuffer());
     const edit=await window.PDFLib.PDFDocument.load(bytes.slice());
     const view=await ctx.pdfjsLib.getDocument({data:bytes.slice()}).promise;
     resources.push({edit,view});
    }
    const pages=[];
    for(const data of progress.pages){
     const i=Number(data.fileIndex),file=selectedFiles[i],resource=resources[i];
     if(!file||!resource||data.pageNo<1||data.pageNo>resource.view.numPages)throw Error('저장된 PDF 원본과 페이지 정보가 일치하지 않습니다.');
     const p={...data,file,edit:resource.edit,view:resource.view,fileName:file.name};
     p.thumb=await thumbnail(p,0.34);pages.push(p);
    }
    const legacyClass=Number(progress.classNo)||0;
     const savedClassAssignments={...(progress.assignClassByStart||{})};
     if(legacyClass&&selectedClassNos.includes(legacyClass)){
      for(const key of Object.keys(progress.assignByStart||{})){
       if(savedClassAssignments[key]==null)savedClassAssignments[key]=legacyClass;
      }
     }
     session={pages,groups:null,assignByStart:{...(progress.assignByStart||{})},assignClassByStart:savedClassAssignments,manualByStart:{...(progress.manualByStart||{})}};
   }
   if(ui.page!=='upload'||!el('fuClassChoices'))return;
   el('fuClassChoices').querySelectorAll('.fu-class-check').forEach(input=>{
    input.checked=selectedClassNos.includes(Number(input.value));
   });
   el('fuAutoVision').checked=draftAutoVision;
   renderFileList();updateExpected();
   if(session){
    drawPageRows(true);el('fuAiScan').disabled=false;
    updateAiProgress(session.pages.every(p=>p.excluded||!p.needsVisual||p.visualChecked)?'done':'idle','이전에 판별한 결과를 복원했습니다.');
   }
   if(el('fuDraftStatus'))el('fuDraftStatus').textContent='✓ 이전 작업 복원: PDF '+selectedFiles.length+'개'+(session?' · AI 판별 '+includedPages(session.pages).filter(p=>p.visualChecked).length+'/'+includedPages(session.pages).length+'쪽':'')+'.';
  }catch(e){
   console.error('PDF 임시 작업 복원 실패',e);
   if(el('fuDraftStatus'))el('fuDraftStatus').textContent='이전 작업 복원 실패: '+e.message+' · 임시 자료를 삭제한 후 다시 선택할 수 있습니다.';
  }
 }
 function renderFileList(){
  const list=el('fuFileList'),total=selectedFiles.reduce((n,f)=>n+f.size,0);
  if(!selectedFiles.length){
   list.innerHTML='<p class="thin-note">아직 추가한 PDF가 없습니다. 여러 파일을 한 번에 끌어다 놓거나 선택하세요.</p>';
  }else{
   list.innerHTML='<div class="pdf-file-summary">선택한 PDF <strong>'+selectedFiles.length+'개</strong> · 합계 '+(total/1024/1024).toFixed(1)+'MB · 아래 순서대로 분석</div>'+
     '<ol class="pdf-selected-files">'+selectedFiles.map((file,i)=>
      '<li><div class="pdf-selected-name"><strong>'+esc(file.name)+'</strong><span>'+(file.size/1024/1024).toFixed(1)+'MB</span></div>'+
      '<div class="pdf-file-buttons"><button type="button" class="btn secondary" data-fu-action="up" data-fu-index="'+i+'" '+(i===0?'disabled':'')+' aria-label="'+(i+1)+'번째 파일 위로">↑</button>'+
      '<button type="button" class="btn secondary" data-fu-action="down" data-fu-index="'+i+'" '+(i===selectedFiles.length-1?'disabled':'')+' aria-label="'+(i+1)+'번째 파일 아래로">↓</button>'+
      '<button type="button" class="btn secondary" data-fu-action="remove" data-fu-index="'+i+'" aria-label="'+(i+1)+'번째 파일 삭제">삭제</button></div></li>'
     ).join('')+'</ol><button type="button" class="btn secondary pdf-clear-button" id="fuClearFiles">전체 파일 목록 비우기</button>';
   el('fuClearFiles').onclick=()=>{if(analysisBusy)return;selectedFiles=[];resetReview();renderFileList();persistFiles();report('선택한 파일을 모두 제거했습니다.');};
  }
 }
 function addFiles(fileList){
  if(analysisBusy)throw Error('PDF 분석이 진행 중입니다. 완료 후 파일을 변경하세요.');
  const incoming=Array.from(fileList||[]);
  if(!incoming.length)return;
  const next=[...selectedFiles];
  let duplicates=0;
  for(const file of incoming){
   if(!/\.pdf$/i.test(file.name)||file.size<=0||file.size>50*1024*1024)
    throw Error(file.name+': 비어 있지 않은 50MB 이하의 PDF만 추가할 수 있습니다.');
   if(next.some(f=>f.name===file.name&&f.size===file.size&&f.lastModified===file.lastModified)){duplicates++;continue;}
   next.push(file);
  }
  if(next.length>20)throw Error('PDF는 한 번에 최대 20개까지 추가할 수 있습니다.');
  const total=next.reduce((n,f)=>n+f.size,0);
  if(total>200*1024*1024)throw Error('여러 PDF의 총 크기는 200MB 이하로 나눠서 분석하세요.');
  selectedFiles=next;
  resetReview();renderFileList();persistFiles();
  report('PDF '+selectedFiles.length+'개를 추가했습니다.'+(duplicates?' 중복 '+duplicates+'개 제외.':'')+' 목록 순서대로 분석합니다. 아직 서버에 업로드하지 않았습니다.');
 }
 const picker=el('fuFiles'),dropzone=el('fuDropzone');
 picker.onchange=()=>{const files=Array.from(picker.files||[]);picker.value='';safe(async()=>addFiles(files));};
 dropzone.onclick=()=>{if(!analysisBusy)picker.click();};
 dropzone.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();if(!analysisBusy)picker.click();}};
 for(const type of ['dragenter','dragover']){
  dropzone.addEventListener(type,e=>{e.preventDefault();e.stopPropagation();if(!analysisBusy)dropzone.classList.add('drag-active');});
 }
 for(const type of ['dragleave','dragend']){
  dropzone.addEventListener(type,e=>{e.preventDefault();e.stopPropagation();if(!dropzone.contains(e.relatedTarget))dropzone.classList.remove('drag-active');});
 }
 dropzone.addEventListener('drop',e=>{
  e.preventDefault();e.stopPropagation();dropzone.classList.remove('drag-active');
  safe(async()=>addFiles(e.dataTransfer?.files));
 });
 el('fuFileList').onclick=e=>{
  const button=e.target.closest('button[data-fu-action]');
  if(!button||analysisBusy)return;
  const i=Number(button.dataset.fuIndex),action=button.dataset.fuAction;
  if(!Number.isInteger(i)||i<0||i>=selectedFiles.length)return;
  if(action==='remove')selectedFiles.splice(i,1);
  else if(action==='up'&&i>0)[selectedFiles[i-1],selectedFiles[i]]=[selectedFiles[i],selectedFiles[i-1]];
  else if(action==='down'&&i<selectedFiles.length-1)[selectedFiles[i+1],selectedFiles[i]]=[selectedFiles[i],selectedFiles[i+1]];
  else return;
  resetReview();renderFileList();persistFiles();report('파일 목록을 변경했습니다. 변경된 순서대로 다시 분석하세요.');
 };
 renderFileList();
 function targetNumbers(){
  if(!selectedClassNos.length)throw Error('업로드할 학급을 하나 이상 선택하세요.');
  return eligibleStudents(state.classes,state.roster,selectedClassNos);
 }
 function checkGroups(){
  try{
   if(!session)throw Error('파일 분석을 먼저 실행하세요.');
   const registered=targetNumbers();
   if(!registered.length)throw Error('선택한 반에 등록된 학생 명단이 없습니다.');
   const selectedPages=includedPages(session.pages);
   if(!selectedPages.length)throw Error('모든 페이지가 제외됐습니다. 저장할 페이지를 하나 이상 복원하세요.');
   const rawGroups=groupPages(selectedPages);
   session.assignByStart??={};
   session.assignClassByStart??={};
   session.manualByStart??={};
   const prepared=rawGroups.map((g,i)=>{
    const first=g.pages[0],key=String(session.pages.indexOf(first));
    if(!session.manualByStart[key]){
     const suggested=suggestStudentAssignment(first,registered);
     session.assignClassByStart[key]=suggested?.classNo||0;
     session.assignByStart[key]=suggested?.number||0;
    }
    const classNo=Number(session.assignClassByStart[key])||0;
    const number=Number(session.assignByStart[key])||0;
    return {group:g,first,key,classNo,number,index:i};
   });
   const candidates=prepared.map(p=>({...p.group,classNo:p.classNo,number:p.number}));
   const checked=checkMultiClassAssignments(candidates,state.classes,state.roster,selectedClassNos,state.submissions);
   session.groups=checked.ready?candidates:null;
   const summaries=prepared.map(p=>{
    const first=p.first,cls=p.classNo,no=p.number,key=p.key,g=p.group;
    const members=registered.filter(st=>st.classNo===cls);
    const classOpts='<option value="">반 선택</option>'+selectedClassNos.map(n=>
     '<option value="'+n+'"'+(n===cls?' selected':'')+'>'+n+'반</option>').join('');
    const numberOpts='<option value="">번호 선택</option>'+members.map(st=>
     '<option value="'+st.number+'"'+(st.number===no?' selected':'')+'>'+st.number+'번 '+esc(st.name)+'</option>').join('');
    const previewNo=first.recognizedNo?esc(first.recognizedNo):'미인식';
    const previewName=first.recognizedName?esc(first.recognizedName):'미인식';
    const src=g.pages.map(x=>esc(x.fileName)+' '+x.pageNo+'쪽('+esc(ROLE_NAMES[x.role])+')').join(' → ');
    return '<tr><td>'+(p.index+1)+'</td><td>'+
     '<div class="fu-student-assignment"><select class="control" data-group-class="'+key+'" aria-label="'+(p.index+1)+'번째 학생 반 선택">'+classOpts+'</select>'+
     '<select class="control" data-group-number="'+key+'" aria-label="'+(p.index+1)+'번째 학생 번호 선택"'+(!cls?' disabled':'')+'>'+numberOpts+'</select></div>'+
     '<small>AI 인식 학번 '+previewNo+' · 이름 '+previewName+'</small></td><td>'+g.pages.length+'장</td>'+
     '<td>'+src+'</td><td>'+g.missingRoles.map(x=>esc(ROLE_NAMES[x])).join(', ')+'</td></tr>';
   }).join('');
   const reason=el('fuUploadBlockReason'),jump=el('fuJumpIssue');
   if(reason){
    reason.textContent=checked.blockers.length
     ?'저장 불가: '+checked.blockers.join(' / ')+' · 학급 및 학생 번호를 확인하세요.'
     :el('fuConfirm').checked?'반·번호 확인 완료. PDF를 저장할 수 있습니다.'
      :'반·번호 확인 완료. 학생별 페이지와 학번·이름을 대조하고 확인 체크박스를 선택하세요.';
    reason.className=checked.blockers.length?'notice warn':'notice good';
   }
   if(jump)jump.hidden=!checked.blockers.length;
   const counts=selectedClassNos.map(n=>{
    const count=candidates.filter(g=>g.classNo===n).length;
    return count?n+'반 '+count+'명':null;
   }).filter(Boolean);
   el('fuGroupSummary').innerHTML='<strong>PDF에서 학생 '+rawGroups.length+'명 분리 · '+(counts.join(' / ')||'반 배정 대기')+
    ' · 저장할 '+selectedPages.length+'장 / 제외 '+(session.pages.length-selectedPages.length)+'장</strong>'+
    '<p>같은 번호가 여러 반에 있어도 별도 학생으로 처리합니다. 모든 학생의 반·번호와 원본 첫 장을 확인한 후 저장하세요.</p>'+
    '<div class="table-wrap"><table class="small-table"><thead><tr><th>순서</th><th>학생의 반·번호</th><th>장수</th><th>정렬된 원본 페이지</th><th>누락된 STEP</th></tr></thead><tbody>'+summaries+'</tbody></table></div>';
   el('fuGroupSummary').querySelectorAll('[data-group-class]').forEach(input=>input.onchange=()=>{
    const key=input.dataset.groupClass;
    session.assignClassByStart[key]=Number(input.value)||0;
    session.assignByStart[key]=0;
    session.manualByStart[key]=true;
    draftConfirmed=false;el('fuConfirm').checked=false;
    persistProgress();checkGroups();
   });
   el('fuGroupSummary').querySelectorAll('[data-group-number]').forEach(input=>input.onchange=()=>{
    const key=input.dataset.groupNumber;
    session.assignByStart[key]=Number(input.value)||0;
    session.manualByStart[key]=true;
    draftConfirmed=false;el('fuConfirm').checked=false;
    persistProgress();checkGroups();
   });
   el('fuUpload').disabled=!checked.ready||!el('fuConfirm').checked;
  }catch(e){
   session.groups=null;
   el('fuGroupSummary').textContent='확인 필요: '+e.message;
   const reason=el('fuUploadBlockReason'),jump=el('fuJumpIssue');
   if(reason){reason.textContent='저장 불가: '+e.message+' · 위 페이지 분류표에서 STEP과 학생 시작 위치를 확인하세요.';reason.className='notice warn';}
   if(jump)jump.hidden=false;
   el('fuUpload').disabled=true;
  }
 }
 function updateAiProgress(phase='idle',message=''){
  if(!session)return;
  const pages=includedPages(session.pages);
  const total=pages.filter(p=>p.needsVisual).length;
  const done=pages.filter(p=>p.needsVisual&&p.visualChecked).length;
  const pending=pages.filter(p=>p.needsVisual&&!p.visualChecked&&!p.manualEdited).length;
  const uncertain=pages.filter(p=>p.visualChecked&&(p.role==='unknown'||p.confidence==='낮음')).length;
  const medium=pages.filter(p=>p.visualChecked&&p.confidence==='보통').length;
  const high=pages.filter(p=>p.visualChecked&&p.confidence==='높음').length;
  const label=el('fuAiProgressTitle'),counter=el('fuAiProgressCount'),bar=el('fuAiProgressBar'),detail=el('fuAiProgressDetail'),retry=el('fuRetryVisual');
  if(!label)return;
  const finished=total-pending;
  const phaseTitle={running:'AI가 인쇄 문항·표·레이아웃을 분석하고 있습니다',done:'AI 페이지 분석 완료',error:'AI 분석 오류 · 중단된 위치부터 재시도 가능',cancel:'AI 페이지 분석 중단',idle:'AI 스캔 페이지 판별 대기',skipped:'AI 분석 동의하지 않음 · 실행되지 않음'};
  label.textContent=phaseTitle[phase]||phaseTitle.idle;
  counter.textContent=finished+'/'+total+'쪽 처리';
  bar.max=Math.max(1,total);
  bar.value=finished;
  detail.textContent=(message?message+' · ':'')+'AI 확실 '+high+'쪽 / AI 확인 권장 '+medium+'쪽 / AI 판별 불확실 '+uncertain+'쪽 / 아직 AI 미분석 '+pending+'쪽';
  if(retry)retry.disabled=analysisBusy||visualBusy||!pages.some(p=>!p.manualEdited&&(p.role==='unknown'||((p.needsVisual||p.confidence==='보통')&&!p.visualChecked)));
 }
 function isAiResultCountMismatch(error){
  const message=String(error?.message||error||'');
  return /AI 페이지 분류 결과 개수가 일치하지 않습니다|AI가 응답한 페이지 수가 일치하지 않습니다/.test(message);
 }
 function isLikelyTransient503(error){
  const code=String(error?.code||'').toLowerCase();
  const message=String(error?.message||'').trim().toLowerCase();
  // A callable request rejected before the handler can surface as Firebase "internal [0]".
  // Do NOT retry explicit validation, authorization or OpenAI quota errors.
  if(/permission-denied|unauthenticated|invalid-argument|resource-exhausted|failed-precondition|deadline-exceeded/.test(code))return false;
  return /\b503\b/.test(message) || code.includes('functions/unavailable') ||
   (code.includes('functions/internal') && /^internal(?:\s*\[0\])?$/.test(message));
 }
 function friendlyAiError(error){
  const raw=String(error?.message||error||'');
  const code=String(error?.code||'');
  if(isLikelyTransient503(error))return 'Firebase AI 함수 서버가 일시적으로 요청을 처리하지 못했습니다(503/내부 오류). 잠시 후 미분석 페이지만 다시 분석하세요. 반복되면 Cloud Run 오류 로그를 확인해야 합니다.';
  if(/401|API 키|failed-precondition/.test(raw))return 'API 키가 유효하지 않거나 서버 설정이 필요합니다. Cloud Shell의 Firebase 함수 상태를 확인하세요.';
  if(/429|resource-exhausted|quota/i.test(raw+' '+code))return 'OpenAI 호출 한도나 크레딧 부족으로 중단되었습니다. 결제/사용 한도를 확인한 후 남은 페이지를 다시 분석하세요.';
  if(/deadline|timeout|시간 초과/i.test(raw+' '+code))return 'AI 응답 시간이 초과됐습니다. 완료된 페이지는 유지됩니다. 남은 페이지를 다시 분석하세요.';
  if(/permission-denied|unauthenticated/i.test(raw+' '+code))return 'Firebase 교사 로그인 또는 AI 함수 권한을 확인하세요.';
  if(/invalid-argument/i.test(raw+' '+code))return '이미지 크기 또는 요청 형식 오류입니다. 오류 메시지를 확인하세요.';
  return raw||'원인을 확인할 수 없습니다. 브라우저 오류와 Firebase Functions 로그를 확인하세요.';
 }
 function updateReviewFilter(){
  const only=el('fuOnlyNeedsReview')?.checked;
  if(!session||!el('fuPageRows'))return;
  el('fuPageRows').querySelectorAll('tr[data-page-index]').forEach(row=>{
   const p=session.pages[Number(row.dataset.pageIndex)];
   row.hidden=!!only&&!p.excluded&&p.role!=='unknown'&&p.confidence!=='보통'&&p.confidence!=='낮음';
  });
 }
 async function runVisualClassification(retryUncertain=false){
  if(!session)throw Error('먼저 PDF 장별 분석을 완료하세요.');
  if(visualBusy)throw Error('AI 페이지 판별이 이미 진행 중입니다.');
  // 성공·실패를 막론하고 이전에 AI 응답을 받은 페이지는 재호출하지 않는다.
  // 다만 교사가 명시적으로 재판별을 요청했고 미처리 페이지가 없을 때만 낮은 신뢰도를 재분석한다.
  const pending=includedPages(session.pages).filter(p=>!p.manualEdited&&p.needsVisual&&!p.visualChecked);
  const candidates=pending.length?pending:retryUncertain?includedPages(session.pages).filter(p=>!p.manualEdited&&p.visualChecked&&p.role==='unknown'):[];
  if(!candidates.length){
   report('미처리 페이지가 없습니다. AI 결과가 불확실하면 직접 재판별 버튼을 누르세요.');
   updateAiProgress('done');
   return;
  }
  const wasAnalyzing=analysisBusy,scanBtn=el('fuAiScan'),stopBtn=el('fuStopAi');
  visualBusy=true;visualCancel=false;analysisBusy=true;
  el('fuConfirm').checked=false;
  if(scanBtn)scanBtn.disabled=true;
   lockClassChoices(true);
  if(stopBtn){stopBtn.hidden=false;stopBtn.disabled=false;}
  for(const id of ['fuInspect','fuFiles']){
   const field=el(id);if(field)field.disabled=true;
  }
  let processed=0,high=0,medium=0,unresolved=0,finalPhase='idle',finalMessage='';
  updateAiProgress('running','요청한 '+candidates.length+'쪽을 순차 처리합니다.');
  try{
   const callable=httpsCallable(ctx.functions,'inspectPages',{timeout:120000});
   // 답안은 학생별 최대 5장. AI 전송도 최대 5장 단위로 구성하되
   // 순서와 관계없이 인쇄 양식으로 STEP을 판별한다. 일부 장이 빠진 학생도 지원.
   const batchSize=5;
   // 생성형 모델이 N장 중 일부 결과만 반환하면 N -> ceil(N/2)+floor(N/2)
   // -> 1장까지 자동 분할해서 빠진 결과를 재요청한다.
   // 실패가 1장 단위에서도 반복되면 그 페이지만 교사 확인 대상으로 남긴다.
   async function classifyWithSplit(images,batchNumber,totalBatches){
    try{
     let response;
     try{
      response=await callable({images});
     }catch(firstError){
      if(!isLikelyTransient503(firstError)||visualCancel)throw firstError;
      report('Cloud Run AI 서버 일시 오류(503 가능): '+batchNumber+'/'+totalBatches+'회차를 한 번만 재시도합니다.');
      updateAiProgress('running','서버 일시 오류 · 2초 후 재시도 1회');
      await new Promise(resolve=>setTimeout(resolve,2000));
      if(visualCancel)throw Error('교사 요청에 따라 AI 자동 분석을 중단했습니다.');
      response=await callable({images});
     }
     const pages=response.data?.pages;
     if(!Array.isArray(pages)||pages.length!==images.length)
      throw Error('AI가 응답한 페이지 수가 일치하지 않습니다. 요청 '+images.length+'쪽 / 결과 '+(Array.isArray(pages)?pages.length:'형식 오류')+'.');
     return pages;
    }catch(error){
     if(!isAiResultCountMismatch(error))throw error;
     if(images.length===1){
      report('1쪽 단위 AI 응답도 누락됨 · 해당 장은 직접 확인 대상으로 남기고 계속 진행합니다.');
      return [{role:'unknown',studentNo:'',studentName:'',confidence:'낮음',reason:'AI 응답 누락 · 인쇄된 STEP을 교사가 직접 확인해 주세요.'}];
     }
     const midpoint=Math.ceil(images.length/2);
     report('AI 반환 페이지 수 불일치 · '+images.length+'쪽 요청을 '+midpoint+'쪽과 '+(images.length-midpoint)+'쪽으로 나눠 다시 분석합니다.');
     updateAiProgress('running','AI 응답 누락 자동 복구: '+images.length+'쪽을 소규모로 분할하여 재시도');
     const left=await classifyWithSplit(images.slice(0,midpoint),batchNumber,totalBatches);
     if(visualCancel)throw Error('교사 요청에 따라 AI 자동 분석을 중단했습니다.');
     const right=await classifyWithSplit(images.slice(midpoint),batchNumber,totalBatches);
     return left.concat(right);
    }
   }
   for(let offset=0;offset<candidates.length;offset+=batchSize){
    if(visualCancel)break;
    const chunk=candidates.slice(offset,offset+batchSize);
    const batchNumber=Math.floor(offset/batchSize)+1,totalBatches=Math.ceil(candidates.length/batchSize);
    const progress='AI 스캔 STEP 자동 판별 '+batchNumber+'/'+totalBatches+'회차 · '+processed+'/'+candidates.length+'쪽 완료';
    report(progress);
    updateAiProgress('running',progress);
    const images=[];
    for(const p of chunk)images.push(await thumbnail(p,1.35));
    let results;
    try{
     results=await classifyWithSplit(images,batchNumber,totalBatches);
    }catch(e){
     const msg=friendlyAiError(e);
     const failedPositions=chunk.map(p=>p.fileName+' '+p.pageNo+'쪽').join(', ');
     throw Error('AI 자동 판별이 '+processed+'/'+candidates.length+'쪽에서 중단됐습니다. '
      +'실패한 원본: '+failedPositions+' · '+msg
      +' · 완료된 STEP은 유지됐습니다. [남은 미판별 페이지 AI 분석 계속]을 누르면 미분석 페이지만 다시 요청합니다.');
    }
    for(let i=0;i<chunk.length;i++){
     const p=chunk[i],success=applyVisualPageResult(p,results[i]);
     processed++;
     if(success){if(p.confidence==='높음')high++;else medium++;}
     else unresolved++;
    }
    drawPageRows();persistProgress();
    const status='진행 '+processed+'/'+candidates.length+'쪽 · AI 높음 '+high
      +' · 보통 '+medium+' · 불확실 '+unresolved;
    report(status);
    updateAiProgress('running',status);
   }
   const finishedMessage=(visualCancel?'AI 분석 중단':'AI 이미지 자동 판별 완료')
      +' · '+processed+'/'+candidates.length+'쪽 처리 · AI 높음 '+high+' / 보통 '+medium
      +' / 판별 불확실 '+unresolved+'쪽. 학생별 첫 장의 이름·학번은 저장 전에 확인하세요.';
   finalPhase=visualCancel?'cancel':'done';finalMessage=finishedMessage;
   persistProgress();report(finishedMessage);
   updateAiProgress(finalPhase,finishedMessage);
  }catch(e){
   const info=friendlyAiError(e);
   finalPhase='error';finalMessage=info;
   persistProgress();report('AI 분석 실패: '+info);
   updateAiProgress('error',info);
   throw e;
  }finally{
   visualBusy=false;
   if(!wasAnalyzing)analysisBusy=false;
   if(!analysisBusy)drawPageRows(true);
   if(stopBtn){stopBtn.hidden=true;stopBtn.disabled=true;}
   if(scanBtn)scanBtn.disabled=!session;
   for(const id of ['fuInspect','fuFiles']){
    const field=el(id);if(field)field.disabled=analysisBusy;
   }
   lockClassChoices(analysisBusy);
   updateAiProgress(finalPhase,finalMessage);
  }
 }
 function drawPageRows(preserveConfirmed=false){
  if(!session||!el('fuReview'))return;
  el('fuReview').hidden=false;
  if(!preserveConfirmed)draftConfirmed=false;
  el('fuConfirm').checked=draftConfirmed;
  const processing=analysisBusy||visualBusy;
  el('fuPageRows').innerHTML=session.pages.map((p,i)=>{
   const removed=p.excluded===true;
   const rowClass=(p.confidence==='높음'?'page-ai-high':p.confidence==='보통'?'page-ai-medium':p.visualChecked&&p.role==='unknown'?'page-ai-unknown':p.role==='unknown'?'page-ai-waiting':'')+(removed?' page-excluded':'');
   const locked=removed||processing?' disabled':'';
   const note=removed?'PDF 저장에서 제외됨 · [복원]을 누르면 다시 포함됩니다.':p.detected||'직접 확인 필요';
   const toggle='<button type="button" title="원본 PDF는 유지하고 저장될 학생 답안에서만 제외합니다" class="btn secondary fu-toggle-exclude" data-page-exclude="'+i+'"'+(processing?' disabled':'')+' aria-label="'+(i+1)+'번 페이지 '+(removed?'복원':'삭제하여 저장 대상에서 제외')+'">'+(removed?'복원':'페이지 삭제')+'</button>';
   return '<tr data-page-index="'+i+'" class="'+rowClass+'"><td><strong>'+(i+1)+'</strong><small>'+esc(p.fileName)+' · '+p.pageNo+'쪽</small>'+toggle+'</td>'+
    '<td><img class="scan-thumb" data-preview="'+i+'" src="'+p.thumb+'" alt="PDF '+(i+1)+'쪽 미리보기" title="클릭하여 확대"></td>'+
    '<td><input type="checkbox" data-start="'+i+'"'+(p.start?' checked':'')+locked+'></td>'+
    '<td><select data-role="'+i+'" class="control"'+locked+'>'+roleOptions(p.role)+'</select></td>'+
    '<td><span class="page-ai-tag '+(removed?'is-unknown':p.manualEdited?'is-text':p.visualChecked?(p.confidence==='높음'?'is-high':p.confidence==='보통'?'is-medium':'is-unknown'):p.role==='unknown'?'is-waiting':'is-text')+'">'+esc(removed?'교사 제외':p.manualEdited?'교사 지정':p.visualChecked?(p.confidence==='높음'?'AI 높음':p.confidence==='보통'?'AI 보통':'AI 불확실'):p.role==='unknown'?'AI 분석 대기':'텍스트 판별')+'</span><small class="page-ai-reason">'+esc(note)+'</small></td>'+
    '</tr>';
  }).join('');
  el('fuPageRows').querySelectorAll('[data-start]').forEach(input=>input.onchange=()=>{
   const p=session.pages[Number(input.dataset.start)];
   if(p.excluded||analysisBusy||visualBusy)return;
   p.start=input.checked;
   if(p.start)p.role='front';else if(p.role==='front')p.role='unknown';
   p.manualEdited=true;p.detected='교사가 직접 페이지 시작을 수정함';p.confidence='교사';
   el('fuConfirm').checked=false;drawPageRows();persistProgress();
  });
  el('fuPageRows').querySelectorAll('[data-role]').forEach(input=>input.onchange=()=>{
   const p=session.pages[Number(input.dataset.role)];
   if(p.excluded||analysisBusy||visualBusy)return;
   p.role=input.value;p.start=p.role==='front';
   p.manualEdited=true;p.detected='교사가 직접 STEP을 지정함';p.confidence='교사';
   el('fuConfirm').checked=false;drawPageRows();persistProgress();
  });
  el('fuPageRows').querySelectorAll('[data-page-exclude]').forEach(btn=>btn.onclick=()=>{
   if(analysisBusy||visualBusy){toast('AI 페이지 판별이 끝난 후 페이지를 제외하거나 복원할 수 있습니다.',true);return;}
   const p=session.pages[Number(btn.dataset.pageExclude)];
   const restore=p.excluded===true;
   p.excluded=!restore;
   draftConfirmed=false;el('fuConfirm').checked=false;
   drawPageRows();persistProgress();
   report(p.fileName+' '+p.pageNo+'쪽을 '+(restore?'복원했습니다.':'저장 대상에서 제외했습니다.')+
    ' PDF 원본은 변경되지 않으며, 저장 전에 학생별 페이지 구성을 다시 확인하세요.');
  });
  el('fuPageRows').querySelectorAll('[data-preview]').forEach(img=>img.onclick=()=>safe(async()=>{
   const p=session.pages[Number(img.dataset.preview)];
   const url=await thumbnail(p,1.4);
   const modal=document.createElement('div');modal.className='page-zoom-overlay';
   modal.innerHTML='<button type="button" class="btn primary">닫기</button><img src="'+url+'" alt="원본 페이지 확대">';
   document.body.appendChild(modal);modal.onclick=()=>modal.remove();
  }));
  updateReviewFilter();checkGroups();
  if(!visualBusy)updateAiProgress('idle');
 }
 function drawUpdatedSelectors(){
  session.pages.forEach((p,i)=>{
   const a=el('fuPageRows').querySelector('[data-start="'+i+'"]');
   const b=el('fuPageRows').querySelector('[data-role="'+i+'"]');
   if(a)a.checked=p.start;if(b)b.value=p.role;
  });
 }
 el('fuJumpIssue').onclick=()=>{
  const inputs=[...el('fuGroupSummary').querySelectorAll('[data-group-number]')];
  const values=inputs.map(x=>x.value);
  const input=inputs.find((x,i)=>!x.value||values.indexOf(x.value)!==i);
  const target=input||el('fuGroupSummary');
  target.scrollIntoView({behavior:'smooth',block:'center'});
  if(input)input.focus({preventScroll:true});
 };
 el('fuConfirm').onchange=()=>{draftConfirmed=el('fuConfirm').checked;checkGroups();persistProgress();};
 el('fuOnlyNeedsReview').onchange=updateReviewFilter;
 el('fuAutoVision').onchange=()=>{draftAutoVision=el('fuAutoVision').checked;persistProgress();};
 el('fuRetryVisual').onclick=()=>safe(async()=>{
  if(!aiServerReady)throw Error('먼저 상단의 AI 서버 연결 점검을 통과해야 합니다.');
  if(!session)throw Error('먼저 PDF 장별 분석을 실행하세요.');
  const pendingCount=includedPages(session.pages).filter(p=>!p.manualEdited&&p.needsVisual&&!p.visualChecked).length;
  const n=pendingCount||includedPages(session.pages).filter(p=>!p.manualEdited&&p.visualChecked&&p.role==='unknown').length;
  if(!n){report('추가 AI 분류가 필요한 페이지가 없습니다.');return;}
  if(!await ask('남은 페이지 AI 자동 판별',
   '미판별·불확실 '+n+'쪽의 이미지를 외부 OpenAI API로 전송합니다. 개인정보 외부 전송·API 비용 발생을 확인하고 허용합니까?',
   '동의하고 남은 페이지 판별'))return;
  await runVisualClassification(true);
 });
 el('fuStopAi').onclick=()=>{visualCancel=true;report('현재 AI 요청이 끝나면 나머지 페이지 판별을 중단합니다.');};

 el('fuDiagnose').onclick=()=>safe(async()=>{
  if(analysisBusy||visualBusy)throw Error('PDF 분석이 진행 중일 때는 서버 점검을 실행할 수 없습니다.');
  if(!await ask('학생 PDF 없이 AI 서버 점검',
    '이 점검은 학생 PDF와 이름을 보내지 않습니다. Firebase 교사 인증, Firestore 권한, 비밀키, OpenAI 모델 접근과 짧은 텍스트 요청을 확인하며 소액의 OpenAI API 사용료가 발생할 수 있습니다. 실행하시겠습니까?',
    'AI 서버 점검 실행'))return;
  const button=el('fuDiagnose'),status=el('fuDiagnosticStatus');
  button.disabled=true;aiServerReady=false;
  status.textContent='서버 연결 검사 중: 교사 인증 → Firestore → API 비밀키 → OpenAI 모델·텍스트 요청';
  try{
   const fn=httpsCallable(ctx.functions,'inspectPages',{timeout:60000});
   const response=await fn({diagnose:true});
   const data=response.data||{};
   if(!data.ok||data.auth!=='ok'||data.firestore!=='ok'||data.secret!=='ok'||data.openai!=='ok')
    throw Error('AI 서버 응답이 진단 성공 상태가 아닙니다.');
   aiServerReady=true;
   status.textContent='✓ AI 서버 점검 통과: 교사 인증 · Firestore · API Secret · OpenAI 연결 및 모델 호출 정상. 이제 PDF 자동 분석을 진행할 수 있습니다.';
  }catch(e){
   status.textContent='✕ AI 서버 점검 실패: '+friendlyAiError(e)+' (오류 코드 '+String(e?.code||'정보 없음')+'). PDF 대량 분석 전에 서버 로그를 확인해야 합니다.';
   throw e;
  }finally{button.disabled=false;}
 });

 el('fuInspect').onclick=()=>safe(async()=>{
  if(session)session=null;
  const files=[...selectedFiles];if(!files.length)throw Error('분석할 PDF 파일을 먼저 추가하세요.');
  const nums=targetNumbers();if(!nums.length)throw Error('학급과 번호 범위를 확인하세요.');
  analysisBusy=true;lockClassChoices(true);el('fuInspect').disabled=true;picker.disabled=true;el('fuAiScan').disabled=true;el('fuReview').hidden=true;
  report('PDF '+files.length+'개를 분석할 준비 중입니다. 파일의 용량과 페이지 수에 따라 브라우저에서 처리 시간이 걸릴 수 있습니다.');
  try{
   if(!window.PDFLib?.PDFDocument)throw Error('PDF 분리 라이브러리를 불러오지 못했습니다. Ctrl+F5로 새로고침하세요.');
   if(!ctx.pdfjsLib?.getDocument)throw Error('PDF 미리보기 라이브러리가 준비되지 않았습니다. Ctrl+F5로 새로고침하세요.');
   const pages=[];
   for(let f=0;f<files.length;f++){
    const file=files[f];
    if(!/\.pdf$/i.test(file.name)||file.size>50*1024*1024)throw Error(file.name+': 50MB 이하 PDF만 가능합니다.');
    const data=new Uint8Array(await file.arrayBuffer());
    const edit=await window.PDFLib.PDFDocument.load(data.slice());
    const view=await ctx.pdfjsLib.getDocument({data:data.slice()}).promise;
    if(edit.getPageCount()!==view.numPages)throw Error('PDF 페이지 수가 일치하지 않습니다.');
    if(pages.length+view.numPages>600)throw Error('한 번에 최대 600쪽까지 분석할 수 있습니다. 더 많은 경우 여러 번으로 나눠 업로드하세요.');
    for(let n=1;n<=view.numPages;n++){
      report('장별 판독 중: '+file.name+' '+n+'/'+view.numPages+'쪽');
      const page=await view.getPage(n);
      let t='';try{t=(await page.getTextContent()).items.map(x=>x.str||'').join(' ')}catch{}
      const role=inferPageRole(t);
      const needsVisual=role==='unknown'||t.replace(/\s/g,'').length<35;
      const p={file,edit,view,fileName:file.name,pageNo:n,role,start:role==='front',
       needsVisual,visualChecked:false,manualEdited:false,confidence:role!=='unknown'?'높음':'미확인',
       detected:role==='unknown'?'이미지 스캔 또는 인쇄문항 확인 필요 · AI 자동 분류 대상':'PDF 텍스트에서 STEP 제목·문항 확인'};
      p.thumb=await thumbnail(p,0.34);
      pages.push(p);
    }
   }
   session={pages,groups:null,assignByStart:{},assignClassByStart:{},manualByStart:{}};
   drawPageRows();persistProgress();el('fuAiScan').disabled=false;
   const n=includedPages(pages).filter(p=>p.needsVisual).length;
   report('PDF '+files.length+'개 · 총 '+pages.length+'쪽의 미리보기를 생성했습니다. AI 이미지 분류 대상 '+n+'쪽.');
   if(n&&el('fuAutoVision').checked&&!aiServerReady){
    report('PDF '+pages.length+'쪽의 미리보기 준비 완료. AI 서버 연결 점검에 통과하지 않아 이미지 자동 전송을 시작하지 않았습니다. 상단 [AI 서버 연결 점검]을 먼저 실행한 뒤, 아래 [남은 미판별 페이지 AI 분석 계속]을 누르세요.');
    updateAiProgress('skipped','AI 서버 진단 미통과 · 학생 PDF 전송 보류');
   }
   else if(n&&el('fuAutoVision').checked){
    const permitted=await ask('스캔 PDF 이미지 AI 분석 동의',
      '스캔된 답안 '+n+'쪽의 페이지 이미지(학생 이름·학번과 필기 포함)를 외부 OpenAI API에 전송해 STEP 제목·문항·레이아웃을 분석합니다. API 사용료가 발생하며 학교 개인정보 처리·외부 전송 지침을 확인해야 합니다. 실행하시겠습니까?',
      '동의하고 AI 자동 판별');
    if(permitted)await runVisualClassification();
    else report('AI 자동 분류를 건너뛰었습니다. 현재 분류와 페이지 미리보기는 유지했습니다. 필요하면 AI 판별 버튼을 별도로 누를 수 있습니다.');
   }
   else if(n)report('PDF '+files.length+'개, '+pages.length+'쪽 · 이미지 자동 분류 '+n+'쪽이 남았습니다. AI 체크 후 다시 분석하거나 AI 버튼을 사용하세요.');
   else report('PDF '+files.length+'개, '+pages.length+'쪽 · 인쇄된 STEP 문항을 텍스트에서 모두 구분했습니다. 아래 학생별 분리 결과를 확인하세요.');
  }catch(error){report((session?'AI 자동 판별 실패: ':'PDF 장별 분석 실패: ')+(error?.message||String(error)));throw error;}
  finally{analysisBusy=false;el('fuInspect').disabled=false;picker.disabled=false;
   if(session)drawPageRows(true);
   lockClassChoices(false);
   if(el('fuAiScan'))el('fuAiScan').disabled=!session;
   const retry=el('fuRetryVisual');
   if(retry)retry.disabled=!session?.pages.some(p=>!p.excluded&&!p.manualEdited&&(p.role==='unknown'||((p.needsVisual||p.confidence==='보통')&&!p.visualChecked)));
  }
 });
 el('fuAiScan').onclick=()=>safe(async()=>{
  if(!aiServerReady)throw Error('AI 서버 연결 점검을 먼저 통과해야 합니다. PDF 이미지 전송은 시작되지 않았습니다.');
  if(!session)throw Error('PDF 장별 분석부터 실행하세요.');
  const pendingCount=includedPages(session.pages).filter(p=>!p.manualEdited&&p.needsVisual&&!p.visualChecked).length;
  const n=pendingCount||includedPages(session.pages).filter(p=>!p.manualEdited&&p.visualChecked&&p.role==='unknown').length;
  if(!n){report('AI가 판독할 미확인 페이지가 없습니다. 보통/낮음 결과를 재검토하려면 해당 STEP을 직접 확인해 주세요.');return;}
  if(!await ask('AI 스캔 페이지 판별',
    '확인되지 않은 '+n+'쪽의 이미지(학번·이름·필기 포함)가 외부 OpenAI API로 전송되며 비용이 발생할 수 있습니다. 학교 개인정보·보안 지침에 따라 이용이 허용되는지 확인했습니까?',
    '동의하고 AI 판별'))return;
  await runVisualClassification(true);
 });
 el('fuUpload').onclick=()=>safe(async()=>{
  if(!session?.groups||!el('fuConfirm').checked)throw Error('각 학생의 반·번호를 확인하고 확인 체크를 완료하세요.');
  const {db,storage,loadAll}=ctx;
  await loadAll();
  checkGroups();
  if(!session?.groups||!el('fuConfirm').checked)
   throw Error('저장 전 학생 명단·반 배정이 변경됐거나 중복 답안이 있습니다. 배정표를 다시 확인하세요.');
  const groups=session.groups;
  const valid=checkMultiClassAssignments(groups,state.classes,state.roster,selectedClassNos,state.submissions);
  if(!valid.ready)throw Error(valid.blockers.join(' / '));
  const classes=[...new Set(groups.map(g=>g.classNo))].sort((a,b)=>a-b);
  const labels=groups.map(g=>g.classNo+'반 '+g.number+'번 '+
   (state.roster.find(st=>st.classNo===g.classNo&&st.number===g.number)?.name||'미등록')).join(', ');
  if(!await ask('학생별 반·번호 확인 및 일괄 PDF 저장',
   '대상 학급 '+classes.map(n=>n+'반').join(', ')+' · 학생 '+groups.length+'명 · 저장할 '+includedPages(session.pages).length+
   '쪽 / 제외 '+(session.pages.length-includedPages(session.pages).length)+'쪽. '+
   '저장 대상: '+labels+' · 학생별 원본 첫 장, 학급·번호·이름을 확인했고 이대로 PDF를 저장하시겠습니까?',
   '확인한 반별 PDF 일괄 저장'))return;
  el('fuUpload').disabled=true;
  const ids=groups.map(()=>crypto.randomUUID()),batchIds=new Map(classes.map(n=>[n,crypto.randomUUID()]));
  const uploaded=[];
  try{
   const b=writeBatch(db);
   for(const cls of classes){
    const numbers=groups.filter(g=>g.classNo===cls).map(g=>g.number);
    b.set(doc(db,'batches',batchIds.get(cls)),{
     classNo:cls,startNo:Math.min(...numbers),endNo:Math.max(...numbers),
     studentNumbers:numbers,status:'진행 중',createdAt:serverTimestamp()
    });
   }
   groups.forEach((g,i)=>{
    b.set(doc(db,'submissions',ids[i]),{
     batchId:batchIds.get(g.classNo),classNo:g.classNo,expectedNo:g.number,assignedNo:g.number,
     pdfPath:'submissions/'+ids[i]+'.pdf',sourceName:g.pages[0].fileName,sourcePage:g.pages[0].pageNo,
     sourcePages:g.pages.map(p=>({file:p.fileName,page:p.pageNo,step:p.role})),pageCount:g.pages.length,missingRoles:g.missingRoles,
     identityConfirmed:false,identityStatus:'첫 장 교사 확인 필요',
     recognizedNo:g.pages[0].recognizedNo||'',recognizedName:g.pages[0].recognizedName||'',recognizedConfidence:g.pages[0].confidence||'',
     aiStatus:'AI 미실행',aiGrade:null,aiSummary:'',aiUncertain:[],teacherGrade:null,pointsSnapshot:null,
     finalized:false,status:'uploading',createdAt:serverTimestamp(),updatedAt:serverTimestamp()
    });
   });
   await b.commit();
   for(let i=0;i<groups.length;i++){
    const g=groups[i];
    report((i+1)+'/'+groups.length+'명 · '+g.classNo+'반 '+g.number+'번: '+g.pages.length+'장 PDF 저장 중…');
    const result=await window.PDFLib.PDFDocument.create();
    for(const p of g.pages){
     const original=await result.copyPages(p.edit,[p.pageNo-1]);
     result.addPage(original[0]);
    }
    const bytes=await result.save();
    if(bytes.length>20*1024*1024)throw Error(g.classNo+'반 '+g.number+'번 PDF가 20MB를 초과합니다.');
    const target='submissions/'+ids[i]+'.pdf';
    await uploadBytes(ref(storage,target),new Blob([bytes],{type:'application/pdf'}),{contentType:'application/pdf'});
    uploaded.push(target);
    await updateDoc(doc(db,'submissions',ids[i]),{status:'ready',updatedAt:serverTimestamp()});
   }
   for(const batchId of batchIds.values()){
    await updateDoc(doc(db,'batches',batchId),{status:'검토 대기'});
   }
   toast(classes.length+'개 반 · '+groups.length+'명 학생별 PDF 저장 완료');
   report('반별 PDF 저장 완료. 채점 현황으로 이동합니다. AI 채점은 별도로 실행합니다.');
   await loadAll();
   try{
    await draftQueue.catch(()=>{});
    await clearUploadDraft(userId);
   }catch(e){console.warn('완료된 임시 작업 삭제 실패',e);}
   selectedFiles=[];session=null;selectedClassNos=[];draftConfirmed=false;draftLoaded=true;
   ui.resultsClass=classes.length===1?String(classes[0]):'all';
   await nav('results');
  }catch(e){
   let cleanupFailed=false;
   for(const p of uploaded){try{await deleteObject(ref(storage,p));}catch{cleanupFailed=true;}}
   for(const id of ids){try{await deleteDoc(doc(db,'submissions',id));}catch{cleanupFailed=true;}}
   for(const batchId of batchIds.values()){try{await deleteDoc(doc(db,'batches',batchId));}catch{cleanupFailed=true;}}
   throw Error(e.message+(cleanupFailed?' (일부 자료는 남아 있을 수 있습니다. 채점 현황에서 확인하세요.)':' (업로드 취소됨)'));
  }finally{if(el('fuUpload'))el('fuUpload').disabled=false;}
 });
 el('fuDeleteDraft').onclick=()=>safe(async()=>{
  if(analysisBusy||visualBusy)throw Error('진행 중인 분석을 먼저 중단하거나 완료하세요.');
  if(!await ask('임시 업로드 작업 삭제',
   '이 브라우저에 임시 저장된 PDF 원본·AI 판별 결과·학생 번호 선택을 삭제합니다. 이미 Firebase에 저장된 학생 답안은 삭제하지 않습니다.','임시 자료 삭제'))return;
  await draftQueue.catch(()=>{});
  await clearUploadDraft(userId);
  session=null;selectedFiles=[];selectedClassNos=[];draftConfirmed=false;
  draftAutoVision=true;draftLoaded=true;
  el('fuClassChoices').querySelectorAll('.fu-class-check').forEach(x=>x.checked=false);el('fuAutoVision').checked=true;
  resetReview();renderFileList();updateExpected();
  el('fuDraftStatus').textContent='이 브라우저의 임시 작업을 삭제했습니다.';
  report('임시 PDF 파일과 판별 결과를 삭제했습니다. 새로운 작업을 시작할 수 있습니다.');
 });
 el('fuAutoVision').checked=draftAutoVision;
 updateExpected();
 if(session){
  drawPageRows(true);
  el('fuAiScan').disabled=false;
  updateAiProgress(session.pages.every(p=>p.excluded||!p.needsVisual||p.visualChecked)?'done':'idle','기존 AI 판별 작업을 유지했습니다.');
  report('이전 PDF 작업이 유지되어 있습니다. 페이지·학생 번호를 확인한 후 저장할 수 있습니다.');
 }else if(selectedFiles.length){
  report('이전에 선택한 PDF '+selectedFiles.length+'개를 유지했습니다. 장별 분석을 계속 진행할 수 있습니다.');
 }
 recoverBrowserDraft();
}
