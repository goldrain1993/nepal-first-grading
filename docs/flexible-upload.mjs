import {doc,writeBatch,updateDoc,deleteDoc,serverTimestamp} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import {ref,uploadBytes,deleteObject} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js';
import {activeNumbers,escapeHtml as esc} from './core.mjs?v=3';
import {readUploadDraft,storeUploadFiles,storeUploadProgress,clearUploadDraft} from './upload-draft.mjs';

function buildPlan(classes,roster,selected,files,existing,activeNumbers){
 const rows=[],groups=[],errors=[];
 for(const file of files)if(!selected.includes(file.classNo))errors.push(file.file.name+': 반 선택 필요');
 for(const n of selected){
  const klass=classes.find(c=>c.classNo===n);
  if(!klass){errors.push(n+'반 설정 없음');continue;}
  const numbers=activeNumbers(klass).map(Number).sort((a,b)=>a-b);
  const members=roster.filter(s=>s.classNo===n&&numbers.includes(s.number)&&String(s.name||'').trim());
  const expected=numbers.length*5;
  const classFiles=files.filter(f=>f.classNo===n);
  const pages=classFiles.flatMap(f=>Array.from({length:f.count},(_,i)=>({file:f.file,fileName:f.file.name,pageNo:i+1})).filter(p=>!f.excluded.includes(p.pageNo)));
  const actual=pages.length,missing= numbers.filter(no=>!members.some(m=>m.number===no));
  const excluded=classFiles.reduce((s,f)=>s+f.excluded.length,0);
  rows.push({classNo:n,students:numbers.length,expected,actual,excluded,files:classFiles.map(f=>f.file.name),missing});
  if(!numbers.length||missing.length||members.length!==numbers.length)errors.push(n+'반 명단 확인 필요'+(missing.length?' ('+missing.join(', ')+'번)':''));
  if(actual!==expected||!numbers.length){errors.push(n+'반 '+(actual<expected?expected-actual+'장 부족':actual-expected+'장 초과')+' (기준 '+expected+'장)');continue;}
  for(let i=0;i<numbers.length;i++){
   const number=numbers[i];
   if(existing.some(s=>s.classNo===n&&s.assignedNo===number))errors.push(n+'반 '+number+'번은 이미 답안이 등록됨');
   groups.push({classNo:n,number,pages:pages.slice(i*5,i*5+5).map((p,j)=>({...p,role:['front','data-cont','strategy','algorithm','test'][j]})),missingRoles:[]});
  }
 }
 return {rows,groups,errors,ready:!!groups.length&&!errors.length};
}

let owner='',selected=[],files=[],loaded=false,busy=false,queue=Promise.resolve();
const el=id=>document.getElementById(id);
const mb=n=>(n/1024/1024).toFixed(1);
function defaultClass(file){
 const matches=[...file.name.matchAll(/(?:^|[^0-9])(\d{1,2})\s*반/g)].map(m=>Number(m[1]));
 const found=[...new Set(matches)].filter(n=>selected.includes(n));
 return found.length===1?found[0]:matches.length===0&&selected.length===1?selected[0]:0;
}
export function renderFlexibleUpload(ctx){
 const {main,heading,state,ui,toast,ask,nav,safe,userId}=ctx;
 if(owner!==userId){owner=userId;selected=[];files=[];loaded=false;busy=false;queue=Promise.resolve();}
 if(!state.classes.length){main(heading('UPLOAD ANSWERS','PDF 업로드','먼저 학급을 설정하세요.')+'<button class="btn primary" id="fuSettings">학급 설정</button>');el('fuSettings').onclick=()=>nav('settings');return;}
 main(heading('UPLOAD ANSWERS','답안 PDF 업로드','반별 번호순으로 정렬된 답안을 5장씩 자동 배정합니다. PDF 등록에는 AI를 사용하지 않습니다.')+
 '<div class="panel"><div class="panel-head"><h2>01. 학급 선택</h2></div><div id="fuClasses" class="fu-class-choices">'+state.classes.map(c=>'<label class="fu-class-choice"><input type="checkbox" value="'+c.classNo+'"'+(selected.includes(c.classNo)?' checked':'')+'> '+c.classNo+'반</label>').join('')+'</div>'+
 '<p class="help-text" id="fuExpected"></p><div class="panel-head"><h2>02. PDF 파일 선택</h2></div>'+
 '<div id="fuDropzone" class="pdf-dropzone" role="button" tabindex="0"><strong>⇩ PDF 파일을 여기로 끌어다 놓으세요</strong><span>여러 반 PDF 동시 추가 가능 · 파일명에 4반, 5반 등 표시하면 자동 연결</span></div>'+
 '<input class="control" type="file" id="fuFiles" accept=".pdf,application/pdf" multiple><div id="fuFileList"></div>'+
 '<p class="help-text">한 반의 PDF가 여러 개라면 해당 반을 지정하고 학생 번호순으로 파일 순서를 정렬하세요. 결번은 등록 명단에서 자동 제외합니다.</p>'+
 '<div class="sub-actions"><button class="btn primary" id="fuInspect">반별 PDF 장수 확인</button><button class="btn secondary" id="fuDeleteDraft">임시 업로드 작업 삭제</button></div>'+
 '<p id="fuStatus" class="help-text" role="status"></p><p id="fuDraftStatus" class="help-text" role="status"></p></div>'+
 '<div class="panel" id="fuReview" hidden><div class="panel-head"><h2>03. 반별 PDF 장수 검증</h2></div><div id="fuGroupSummary"></div>'+
 '<p class="help-text">정상 장수인 반은 학생 번호순으로 5장씩 배정됩니다. 불필요한 장은 파일별 페이지 확인에서 제외·복원할 수 있습니다.</p>'+
 '<div id="fuPreview"></div><p id="fuUploadBlockReason" class="notice warn" role="status"></p>'+
 '<button class="btn primary" id="fuUpload" disabled>반별 PDF 일괄 저장</button></div>');
 const alive=()=>ui.page==='upload'&&owner===userId&&!!el('fuClasses');
 const report=s=>{if(alive())el('fuStatus').textContent=s};
 const draftStatus=s=>{if(alive())el('fuDraftStatus').textContent=s};
 const plan=()=>buildPlan(state.classes,state.roster,selected,files,state.submissions,activeNumbers);
 function persist(writeFiles=false){
  if(!userId)return;
  const originals=files.map(f=>f.file),snapshot={classNos:[...selected],orderedFiles:files.map(f=>({classNo:f.classNo,count:f.count,excluded:[...f.excluded]}))};
  queue=queue.catch(()=>{}).then(async()=>{if(writeFiles)await storeUploadFiles(userId,originals);await storeUploadProgress(userId,snapshot);});
  queue.catch(()=>draftStatus('브라우저 임시 저장 공간 부족 또는 권한 오류. 현재 탭 작업은 유지됩니다.'));
 }
 function draw(){
  if(!alive())return;
  el('fuClasses').querySelectorAll('input').forEach(x=>{x.checked=selected.includes(Number(x.value));x.disabled=busy});
  el('fuExpected').textContent=selected.length?selected.map(n=>{const c=state.classes.find(x=>x.classNo===n),k=c?activeNumbers(c).length:0;return n+'반 '+k+'명 × 5 = '+k*5+'장'}).join(' / '):'학급을 하나 이상 선택하세요.';
  el('fuFiles').disabled=busy;
  el('fuInspect').disabled=busy||!files.length||!selected.length;
  el('fuDeleteDraft').disabled=busy;
  el('fuFileList').innerHTML=files.length?'<p>PDF '+files.length+'개 · 총 '+mb(files.reduce((s,f)=>s+f.file.size,0))+'MB</p><ol class="pdf-selected-files">'+files.map((f,i)=>'<li><div class="pdf-selected-name"><strong>'+esc(f.file.name)+'</strong><span>'+mb(f.file.size)+'MB · '+(f.count==null?'장수 확인 전':(f.count-f.excluded.length)+'장')+'</span></div><div class="pdf-file-buttons"><select class="control" data-class="'+i+'" aria-label="PDF 대상 반"><option value="0">반 선택</option>'+selected.map(n=>'<option value="'+n+'"'+(f.classNo===n?' selected':'')+'>'+n+'반</option>').join('')+'</select><button class="btn secondary" data-action="up" data-i="'+i+'"'+(i===0?' disabled':'')+'>↑</button><button class="btn secondary" data-action="down" data-i="'+i+'"'+(i===files.length-1?' disabled':'')+'>↓</button><button class="btn secondary" data-action="remove" data-i="'+i+'">삭제</button></div></li>').join('')+'</ol>':'<p class="thin-note">아직 추가한 PDF가 없습니다.</p>';
  if(busy)el('fuFileList').querySelectorAll('button,select').forEach(x=>x.disabled=true);
  const ready=files.length&&files.every(f=>Number.isInteger(f.count));
  el('fuReview').hidden=!ready;
  if(!ready)return;
  const p=plan();
  el('fuGroupSummary').innerHTML='<div class="table-wrap"><table class="small-table"><thead><tr><th>학급</th><th>학생 수</th><th>필요 장수</th><th>실제 장수</th><th>차이</th><th>결과</th></tr></thead><tbody>'+p.rows.map(r=>'<tr><td>'+r.classNo+'반</td><td>'+r.students+'명</td><td>'+r.expected+'장</td><td>'+r.actual+'장'+(r.excluded?' (제외 '+r.excluded+'장)':'')+'</td><td>'+(r.actual-r.expected>0?'+':'')+(r.actual-r.expected)+'</td><td>'+(r.expected===r.actual&&r.students&&!r.missing.length?'✓ 일치':'확인 필요')+'</td></tr>').join('')+'</tbody></table></div>'+
  '<details '+(p.rows.some(r=>r.expected!==r.actual)?'open':'')+'><summary>원본 페이지 확인 / 불필요한 장 제외</summary><div class="sub-actions">'+files.map((f,i)=>'<button class="btn secondary" data-preview="'+i+'">'+esc(f.file.name)+' ('+f.count+'장)</button>').join('')+'</div></details>';
  el('fuUploadBlockReason').className='notice '+(p.ready?'good':'warn');
  el('fuUploadBlockReason').textContent=p.ready?'모든 반의 장수가 일치합니다. 학생 '+p.groups.length+'명에게 번호순으로 자동 배정합니다.':'저장 불가: '+p.errors.join(' / ');
  el('fuUpload').disabled=busy||!p.ready;
  if(busy)el('fuGroupSummary').querySelectorAll('button').forEach(x=>x.disabled=true);
 }
 function add(incoming){
  if(busy)return;
  const next=Array.from(incoming||[]);
  for(const file of next)if(!/\.pdf$/i.test(file.name)||!file.size)throw Error(file.name+': 비어 있지 않은 PDF만 추가할 수 있습니다.');
  for(const file of next){
   if(files.some(f=>f.file.name===file.name&&f.file.size===file.size&&f.file.lastModified===file.lastModified))continue;
   files.push({file,classNo:defaultClass(file),count:null,excluded:[]});
  }
  el('fuPreview').innerHTML='';draw();persist(true);report('PDF '+files.length+'개 선택됨. 반별 장수를 확인하세요.');
 }
 el('fuClasses').onchange=()=>{if(busy)return;selected=[...el('fuClasses').querySelectorAll('input:checked')].map(x=>Number(x.value)).sort((a,b)=>a-b);for(const f of files)if(!selected.includes(f.classNo))f.classNo=defaultClass(f.file);el('fuPreview').innerHTML='';draw();persist();};
 const picker=el('fuFiles'),drop=el('fuDropzone');
 picker.onchange=()=>{const incoming=[...picker.files];picker.value='';safe(async()=>add(incoming));};
 drop.onclick=()=>{if(!busy)picker.click()};
 drop.onkeydown=e=>{if(!busy&&(e.key==='Enter'||e.key===' ')){e.preventDefault();picker.click()}};
 for(const type of ['dragover','dragenter'])drop.addEventListener(type,e=>{e.preventDefault();if(!busy)drop.classList.add('drag-active')});
 drop.addEventListener('dragleave',()=>drop.classList.remove('drag-active'));
 drop.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('drag-active');safe(async()=>add(e.dataTransfer.files))});
 el('fuFileList').onchange=e=>{if(busy||!e.target.matches('[data-class]'))return;files[Number(e.target.dataset.class)].classNo=Number(e.target.value);el('fuPreview').innerHTML='';draw();persist()};
 el('fuFileList').onclick=e=>{const b=e.target.closest('[data-action]');if(!b||busy)return;const i=Number(b.dataset.i),a=b.dataset.action;if(a==='remove')files.splice(i,1);else if(a==='up'&&i>0)[files[i-1],files[i]]=[files[i],files[i-1]];else if(a==='down'&&i<files.length-1)[files[i+1],files[i]]=[files[i],files[i+1]];el('fuPreview').innerHTML='';draw();persist(true);};
 async function inspect(){
  if(busy)return;
  if(!selected.length||!files.length)throw Error('학급과 PDF를 선택하세요.');
  busy=true;for(const f of files)f.count=null;draw();el('fuPreview').innerHTML='';
  try{
   if(!window.PDFLib?.PDFDocument)throw Error('PDF 라이브러리가 아직 준비되지 않았습니다. 새로고침하세요.');
   for(const f of files){
    report(f.file.name+' 장수 확인 중…');
    const pdf=await window.PDFLib.PDFDocument.load(await f.file.arrayBuffer());
    f.count=pdf.getPageCount();f.excluded=f.excluded.filter(n=>n>=1&&n<=f.count);
   }
   persist();report('반별 PDF 장수 확인 완료. 장수가 맞으면 바로 저장할 수 있습니다.');
  }finally{busy=false;draw();}
 }
 el('fuInspect').onclick=()=>safe(inspect);
 let previewToken=0;
 el('fuGroupSummary').onclick=e=>{const b=e.target.closest('[data-preview]');if(!b||busy)return;safe(async()=>{
  const f=files[Number(b.dataset.preview)],token=++previewToken;
  if(!f)return;
  const box=el('fuPreview');box.innerHTML='<p>원본 미리보기 로딩 중…</p>';
  const task=ctx.pdfjsLib.getDocument({data:new Uint8Array(await f.file.arrayBuffer())});
  try{
   const pdf=await task.promise;
   for(let start=1;start<=pdf.numPages;start+=20){
    if(token!==previewToken||!alive()||!box.isConnected)return;
    if(start===1)box.innerHTML='<h3>'+esc(f.file.name)+'</h3><p>삭제는 저장 대상에서만 제외됩니다. 원본 파일은 유지됩니다.</p>';
    for(let n=start;n<=Math.min(start+19,pdf.numPages);n++){
     if(token!==previewToken||!alive()||!box.isConnected)return;
     const page=await pdf.getPage(n),viewport=page.getViewport({scale:0.45}),canvas=document.createElement('canvas');
     canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
     await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
     const row=document.createElement('div');row.className='sub-actions';
     const img=document.createElement('img');img.className='scan-thumb';img.src=canvas.toDataURL('image/jpeg',0.75);img.alt=n+'쪽';img.title='클릭하면 원본 확대';img.style.cursor='zoom-in';canvas.width=canvas.height=1;
     img.onclick=()=>safe(async()=>{const t=ctx.pdfjsLib.getDocument({data:new Uint8Array(await f.file.arrayBuffer())});try{const pdf=await t.promise,p=await pdf.getPage(n),v=p.getViewport({scale:1.4}),c=document.createElement('canvas');c.width=Math.ceil(v.width);c.height=Math.ceil(v.height);await p.render({canvasContext:c.getContext('2d'),viewport:v}).promise;const modal=document.createElement('div');modal.className='page-zoom-overlay';const close=document.createElement('button');close.className='btn primary';close.textContent='닫기';modal.append(close,c);document.body.append(modal);modal.onclick=()=>modal.remove();}finally{await t.destroy();}});
     const label=document.createElement('strong');label.textContent=n+'쪽';
     const btn=document.createElement('button');btn.className='btn secondary';btn.type='button';
     const paint=()=>{btn.textContent=f.excluded.includes(n)?'복원':'페이지 삭제';row.style.opacity=f.excluded.includes(n)?'0.55':'1'};
     btn.onclick=()=>{if(busy||!files.includes(f))return;f.excluded=f.excluded.includes(n)?f.excluded.filter(x=>x!==n):[...f.excluded,n];paint();draw();persist();};
     paint();row.append(label,img,btn);box.append(row);page.cleanup();
    }
   }
  }finally{await task.destroy();}
 })};
 el('fuDeleteDraft').onclick=()=>safe(async()=>{if(busy)return;if(!await ask('임시 업로드 작업 삭제','브라우저에 보관한 PDF만 삭제합니다. 이미 등록된 답안은 유지됩니다.','임시 자료 삭제'))return;await queue.catch(()=>{});await clearUploadDraft(userId);selected=[];files=[];previewToken++;el('fuPreview').innerHTML='';draw();report('임시 자료를 삭제했습니다.');});
 el('fuUpload').onclick=()=>safe(async()=>{
  if(busy||!files.length||files.some(f=>f.count==null))return;
  busy=true;previewToken++;draw();
  const {db,storage,loadAll}=ctx;
  try{
   await loadAll();
   const p=plan();
   if(!p.ready)throw Error(p.errors.join(' / '));
   const groups=p.groups,classes=selected.slice();
   if(!await ask('반별 PDF 일괄 저장',p.rows.map(r=>r.classNo+'반 '+r.students+'명 · '+r.actual+'장 · '+r.files.join(', ')).join(' / ')+' — 각 반 PDF가 학생 번호순으로 정렬되어 있다면 그대로 저장합니다.','일괄 저장'))return;
   const ids=groups.map(()=>crypto.randomUUID()),batchIds=new Map(classes.map(n=>[n,crypto.randomUUID()]));
   const uploaded=[],createdIds=[],createdBatches=[];
   try{
    for(const cls of classes){
     const numbers=groups.filter(g=>g.classNo===cls).map(g=>g.number);
     await writeBatch(db).set(doc(db,'batches',batchIds.get(cls)),{classNo:cls,startNo:Math.min(...numbers),endNo:Math.max(...numbers),studentNumbers:numbers,status:'진행 중',createdAt:serverTimestamp()}).commit();
     createdBatches.push(batchIds.get(cls));
    }
    for(let start=0;start<groups.length;start+=400){
     const b=writeBatch(db),end=Math.min(start+400,groups.length);
     for(let i=start;i<end;i++){
      const g=groups[i];
      b.set(doc(db,'submissions',ids[i]),{batchId:batchIds.get(g.classNo),classNo:g.classNo,expectedNo:g.number,assignedNo:g.number,pdfPath:'submissions/'+ids[i]+'.pdf',sourceName:g.pages[0].fileName,sourcePage:g.pages[0].pageNo,sourcePages:g.pages.map(p=>({file:p.fileName,page:p.pageNo,step:p.role})),pageCount:5,missingRoles:[],identityConfirmed:false,identityStatus:'첫 장 교사 확인 필요',recognizedNo:'',recognizedName:'',recognizedConfidence:'',aiStatus:'AI 미실행',aiGrade:null,aiSummary:'',aiUncertain:[],teacherGrade:null,pointsSnapshot:null,finalized:false,status:'uploading',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
     }
     await b.commit();createdIds.push(...ids.slice(start,end));
    }
    let sourceFile=null,source=null;
    for(let i=0;i<groups.length;i++){
     const g=groups[i];report((i+1)+'/'+groups.length+'명 · '+g.classNo+'반 '+g.number+'번 PDF 저장 중…');
     const result=await window.PDFLib.PDFDocument.create();
     for(const p of g.pages){
      if(sourceFile!==p.file){sourceFile=p.file;source=await window.PDFLib.PDFDocument.load(await p.file.arrayBuffer());}
      const [page]=await result.copyPages(source,[p.pageNo-1]);result.addPage(page);
     }
     const bytes=await result.save();
     if(bytes.length>20*1024*1024)throw Error(g.classNo+'반 '+g.number+'번 학생별 분리 PDF가 서버 허용 용량 20MB를 초과합니다.');
     const target='submissions/'+ids[i]+'.pdf';
     await uploadBytes(ref(storage,target),new Blob([bytes],{type:'application/pdf'}),{contentType:'application/pdf'});uploaded.push(target);
     await updateDoc(doc(db,'submissions',ids[i]),{status:'ready',updatedAt:serverTimestamp()});
    }
    for(const id of batchIds.values())await updateDoc(doc(db,'batches',id),{status:'검토 대기'});
    toast(classes.length+'개 반 · '+groups.length+'명 학생별 PDF 저장 완료');
    await queue.catch(()=>{});try{await clearUploadDraft(userId)}catch(e){console.warn(e)}
    selected=[];files=[];ui.resultsClass=classes.length===1?String(classes[0]):'all';await nav('results');
   }catch(e){
    let failed=false;
    for(const p of uploaded)try{await deleteObject(ref(storage,p))}catch{failed=true}
    for(const id of createdIds)try{await deleteDoc(doc(db,'submissions',id))}catch{failed=true}
    for(const id of createdBatches)try{await deleteDoc(doc(db,'batches',id))}catch{failed=true}
    throw Error(e.message+(failed?' (일부 자료가 남았을 수 있습니다. 채점 현황 확인 필요)':' (업로드 취소됨)'));
   }
  }finally{busy=false;draw();}
 });
 draw();
 if(!loaded&&userId){
  loaded=true;
  safe(async()=>{
   const draft=await readUploadDraft(userId);
   if(!alive()||files.length||selected.length||!draft.files.length)return;
   const p=draft.progress||{},saved=p.classNos||(p.classNo?[p.classNo]:[]);
   selected=saved.map(Number).filter(n=>state.classes.some(c=>c.classNo===n)).sort((a,b)=>a-b);
   files=draft.files.map((file,i)=>{
    const meta=p.orderedFiles?.[i],legacy=(p.pages||[]).filter(x=>x.fileIndex===i);
    const classNo=selected.includes(meta?.classNo)?meta.classNo:defaultClass(file);
    return {file,classNo,count:meta?.count??null,excluded:meta?.excluded??legacy.filter(x=>x.excluded).map(x=>x.pageNo)};
   });
   draw();draftStatus('이전 PDF 임시 작업을 복원했습니다. 기존 수동 제외 페이지는 유지됩니다.');
   if(p.pages?.length||files.some(f=>f.count!=null))await inspect();
  });
 }
}
